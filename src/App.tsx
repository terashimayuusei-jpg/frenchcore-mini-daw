import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectStore } from './store/useProjectStore';
import { audioBufferCache } from './audio/AudioBufferCache';
import { audioEngine } from './audio/AudioEngine';
import { clearVocalChopCaches } from './audio/VocalChopEngine';
import { exportProjectToWav } from './audio/WavExporter';
import {
  clearAllPersistenceData,
  downloadProjectJson,
  loadAllAudioFilesFromDB,
  loadProjectFromDB,
  parseImportedProjectJson,
  saveAudioFileToDB,
  saveProjectToDB,
} from './storage/ProjectPersistence';
import { TransportBar } from './components/TransportBar';
import { TimelineCanvas, type SelectedClipRef } from './components/TimelineCanvas';
import { SynthPresetPanel } from './components/SynthPresetPanel';
import { VocalChopModal, VocalChopTrackBar } from './components/VocalChopModal';
import { KickLane } from './components/KickLane';
import type { AudioClip } from './types/project';

const MIN_PPB = 16;
const MAX_PPB = 160;

export default function App() {
  const project = useProjectStore((s) => s.project);
  const loadProject = useProjectStore((s) => s.loadProject);
  const resetProject = useProjectStore((s) => s.resetProject);
  const addClip = useProjectStore((s) => s.addClip);
  const setKickFile = useProjectStore((s) => s.setKickFile);
  const updateVocalChopTrack = useProjectStore((s) => s.updateVocalChopTrack);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    'IndexedDBから前回のプロジェクトを確認中...'
  );
  const [saveStatus, setSaveStatus] = useState<'loading' | 'saving' | 'saved' | 'error'>(
    'loading'
  );
  const [fileNames, setFileNames] = useState<Record<string, string>>({});
  const [cacheVersion, setCacheVersion] = useState(0);

  // TimelineCanvas / SynthPresetPanel / VocalChopTrackBar / KickLane 共通のズーム・スクロール状態
  const [pixelsPerBeat, setPixelsPerBeat] = useState(44);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);

  // Vocal Chop モーダル開閉＆初期表示4小節ページ
  const [isVocalChopOpen, setIsVocalChopOpen] = useState(false);
  const [vocalChopInitialPage, setVocalChopInitialPage] = useState<number | undefined>(
    undefined
  );

  const isHydratingRef = useRef(true);
  const resyncTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);

  // 1. 起動時にIndexedDBから音声ファイルとRemixProjectを復元
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const [savedFiles, savedProject] = await Promise.all([
          loadAllAudioFilesFromDB(),
          loadProjectFromDB(),
        ]);
        if (cancelled) return;

        const ctx = audioEngine.getContext();
        const restoredNames: Record<string, string> = {};

        for (const rec of savedFiles) {
          try {
            await audioBufferCache.decodeFromArrayBuffer(
              ctx,
              rec.rawArrayBuffer,
              rec.fileId,
              rec.fileName
            );
            restoredNames[rec.fileId] = rec.fileName;
          } catch (decodeErr) {
            console.warn(`音声復元に失敗: ${rec.fileName}`, decodeErr);
          }
        }

        if (cancelled) return;
        setFileNames(restoredNames);
        setCacheVersion((v) => v + 1);

        if (savedProject) {
          loadProject(savedProject);
          useProjectStore.temporal.getState().clear();
          setStatusMessage(
            `前回のプロジェクト「${savedProject.name}」と音声${Object.keys(restoredNames).length}件を復元しました。`
          );
        } else {
          setStatusMessage(
            '1. キックWAV読込 → 2. Stem・ボーカルチョップ・内蔵FX配置 → 3. 再生・WAV書き出し'
          );
        }
        setSaveStatus('saved');
      } catch (err) {
        console.error('IndexedDB復元エラー:', err);
        setStatusMessage('IndexedDBからの復元に失敗しました（新規プロジェクトで開始します）。');
        setSaveStatus('error');
      } finally {
        isHydratingRef.current = false;
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [loadProject]);

  // 2. RemixProject変更時にIndexedDBへデバウンス自動保存（450ms）
  useEffect(() => {
    if (isHydratingRef.current) return;
    setSaveStatus('saving');

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      void saveProjectToDB(project)
        .then(() => setSaveStatus('saved'))
        .catch((err) => {
          console.error('自動保存失敗:', err);
          setSaveStatus('error');
        });
    }, 450);

    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [project]);

  // 3. 再生終了の検知（ループOFF時に最後まで到達した場合）
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      if (!audioEngine.isPlaying) {
        setIsPlaying(false);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  // 4. 再生中にプロジェクト変更したら120ms後に現在位置から再スケジュール
  useEffect(() => {
    if (!audioEngine.isPlaying) return;
    if (resyncTimerRef.current !== null) {
      window.clearTimeout(resyncTimerRef.current);
    }
    resyncTimerRef.current = window.setTimeout(() => {
      if (audioEngine.isPlaying) {
        void audioEngine.play(project, audioEngine.getCurrentBeat());
      }
    }, 120);

    return () => {
      if (resyncTimerRef.current !== null) {
        window.clearTimeout(resyncTimerRef.current);
      }
    };
  }, [project]);

  // 共通スクロール＆ズーム制御
  const handleScrollLeftChange = useCallback(
    (next: number) => {
      const maxScroll = Math.max(0, project.totalBars * 4 * pixelsPerBeat - 200);
      setScrollLeft(Math.max(0, Math.min(maxScroll, next)));
    },
    [project.totalBars, pixelsPerBeat]
  );

  const handleZoomChange = useCallback(
    (nextPpb: number, anchorX?: number) => {
      const clamped = Math.max(MIN_PPB, Math.min(MAX_PPB, nextPpb));
      if (Math.abs(clamped - pixelsPerBeat) < 0.1) return;

      if (anchorX !== undefined) {
        const beatAtAnchor = (scrollLeft + anchorX) / pixelsPerBeat;
        const nextScroll = beatAtAnchor * clamped - anchorX;
        const maxScroll = Math.max(0, project.totalBars * 4 * clamped - 200);
        setScrollLeft(Math.max(0, Math.min(maxScroll, nextScroll)));
      }
      setPixelsPerBeat(clamped);
    },
    [pixelsPerBeat, scrollLeft, project.totalBars]
  );

  // トランスポート操作
  const handlePlayPause = useCallback(async () => {
    if (audioEngine.isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
    } else {
      await audioEngine.play(project);
      setIsPlaying(true);
    }
  }, [project]);

  const handleStop = useCallback(() => {
    const resetBeat = project.loopEnabled ? project.loopStartBeat : 0;
    audioEngine.stop(resetBeat);
    setIsPlaying(false);
  }, [project.loopEnabled, project.loopStartBeat]);

  const handleSeek = useCallback(
    (beat: number) => {
      audioEngine.seek(beat, project);
    },
    [project]
  );

  // グローバルショートカット（Spaceで再生/一時停止、Ctrl+Z / Ctrl+Y でUndo/Redo）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void handlePlayPause();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          useProjectStore.temporal.getState().redo();
        } else {
          useProjectStore.temporal.getState().undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        useProjectStore.temporal.getState().redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePlayPause]);

  // キックWAV読み込み＋IndexedDB永続化
  const handleUploadKick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    isPunch = false
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ctx = audioEngine.getContext();
      const entry = await audioBufferCache.decodeAndStore(ctx, file);
      await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
      setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));
      setKickFile(entry.fileId, isPunch);
      setCacheVersion((v) => v + 1);
      setStatusMessage(
        `${isPunch ? 'パンチWAV' : 'キックWAV'}を読み込み・保存しました: ${entry.fileName}`
      );
    } catch (err) {
      console.error(err);
      setStatusMessage('キックWAVのデコードに失敗しました。');
    } finally {
      e.target.value = '';
    }
  };

  // Stem WAV読み込み＋IndexedDB永続化
  const handleUploadStem = async (
    trackId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ctx = audioEngine.getContext();
      const entry = await audioBufferCache.decodeAndStore(ctx, file);
      await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
      setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));

      const defaultSourceBpm = 140;
      const estimatedBeats = Math.max(
        4,
        Math.round((entry.buffer.duration / (60 / defaultSourceBpm)) * 4) / 4
      );
      const startBeat = Math.floor(audioEngine.getCurrentBeat());
      const maxRemaining = Math.max(4, project.totalBars * 4 - startBeat);

      const newClip: AudioClip = {
        id: crypto.randomUUID(),
        fileId: entry.fileId,
        name: entry.fileName,
        sourceBpm: defaultSourceBpm,
        stretchMode: 'repitch',
        pitchSemitones: 0,
        startBeat,
        offsetSec: 0,
        durationBeats: Math.min(estimatedBeats, maxRemaining),
        gain: 1.0,
      };
      addClip(trackId, newClip);
      setSelectedClip({ trackId, clipId: newClip.id });

      // Vocalトラックへ読み込んだ際、ボーカルチョップソースが未設定なら自動選択
      if (trackId === 'stem-vocal' && !project.vocalChopTrack.sourceFileId) {
        updateVocalChopTrack({ sourceFileId: entry.fileId });
      }

      setCacheVersion((v) => v + 1);
      setStatusMessage(
        `ステムを追加・保存しました: ${entry.fileName}（クリップ選択時の上部欄で原曲BPM調整可）`
      );
    } catch (err) {
      console.error(err);
      setStatusMessage('音声ファイルのデコードに失敗しました。');
    } finally {
      e.target.value = '';
    }
  };

  // Vocal Chopモーダル内からの直接WAV読み込み＋IndexedDB永続化
  const handleUploadVocalChopSource = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ctx = audioEngine.getContext();
      const entry = await audioBufferCache.decodeAndStore(ctx, file);
      await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
      setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));
      updateVocalChopTrack({ sourceFileId: entry.fileId });
      setCacheVersion((v) => v + 1);
      setStatusMessage(`ボーカルチョップ用WAVを読み込み・保存しました: ${entry.fileName}`);
    } catch (err) {
      console.error(err);
      setStatusMessage('ボーカルWAVのデコードに失敗しました。');
    } finally {
      e.target.value = '';
    }
  };

  // WAV書き出し
  const handleExportWav = async (loopOnly: boolean) => {
    setIsExporting(true);
    setStatusMessage('48kHz / 24-bit WAVをレンダリング中...');
    try {
      const range = loopOnly
        ? { startBeat: project.loopStartBeat, endBeat: project.loopEndBeat }
        : undefined;
      await exportProjectToWav(project, range);
      setStatusMessage('WAVファイルの書き出しが完了しました。');
    } catch (err) {
      console.error(err);
      setStatusMessage('WAV書き出し中にエラーが発生しました。');
    } finally {
      setIsExporting(false);
    }
  };

  // プロジェクトJSONエクスポート
  const handleExportJson = () => {
    downloadProjectJson(project);
    setStatusMessage(`プロジェクトJSONをエクスポートしました: ${project.name}.json`);
  };

  // プロジェクトJSONインポート
  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedProjectJson(text);

      audioEngine.stop(imported.loopEnabled ? imported.loopStartBeat : 0);
      setIsPlaying(false);
      setSelectedClip(null);
      loadProject(imported);
      useProjectStore.temporal.getState().clear();

      const referencedIds = new Set<string>();
      if (imported.kickTrack.kickFileId) referencedIds.add(imported.kickTrack.kickFileId);
      if (imported.kickTrack.punchFileId) referencedIds.add(imported.kickTrack.punchFileId);
      if (imported.vocalChopTrack.sourceFileId) {
        referencedIds.add(imported.vocalChopTrack.sourceFileId);
      }
      for (const track of imported.stemTracks) {
        for (const clip of track.clips) referencedIds.add(clip.fileId);
      }
      const missingCount = Array.from(referencedIds).filter(
        (id) => !audioBufferCache.getBuffer(id)
      ).length;

      setStatusMessage(
        missingCount > 0
          ? `「${imported.name}」を読み込みました（未キャッシュ音声 ${missingCount}件あり：必要に応じてWAVを再読込してください）`
          : `プロジェクト「${imported.name}」を読み込みました。`
      );
    } catch (err) {
      console.error(err);
      setStatusMessage(
        err instanceof Error
          ? `JSONインポート失敗: ${err.message}`
          : 'JSONの読み込みに失敗しました。'
      );
    } finally {
      e.target.value = '';
    }
  };

  // 新規プロジェクト初期化
  const handleNewProject = async () => {
    if (!window.confirm('現在のプロジェクトとブラウザ保存済み音声を初期化しますか？')) {
      return;
    }
    audioEngine.stop(0);
    setIsPlaying(false);
    setSelectedClip(null);
    setIsVocalChopOpen(false);
    audioBufferCache.clear();
    clearVocalChopCaches();
    setFileNames({});
    await clearAllPersistenceData();
    resetProject();
    useProjectStore.temporal.getState().clear();
    setCacheVersion((v) => v + 1);
    setScrollLeft(0);
    setStatusMessage('新規プロジェクトを作成しました。');
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-3 md:p-4 font-sans">
      <div className="max-w-[1440px] mx-auto space-y-3">
        <TransportBar
          isPlaying={isPlaying}
          isExporting={isExporting}
          statusMessage={statusMessage}
          saveStatus={saveStatus}
          onPlayPause={() => void handlePlayPause()}
          onStop={handleStop}
          onExportWav={(loopOnly) => void handleExportWav(loopOnly)}
          onExportJson={handleExportJson}
          onImportJson={(e) => void handleImportJson(e)}
          onNewProject={() => void handleNewProject()}
        />

        <TimelineCanvas
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          cacheVersion={cacheVersion}
          selectedClip={selectedClip}
          onSelectClip={setSelectedClip}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onSeek={handleSeek}
          onUploadStem={(trackId, e) => void handleUploadStem(trackId, e)}
          onStatusMessage={setStatusMessage}
        />

        <VocalChopTrackBar
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          fileNames={fileNames}
          onOpenModal={(barPage) => {
            setVocalChopInitialPage(barPage);
            setIsVocalChopOpen(true);
          }}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
        />

        <SynthPresetPanel
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onStatusMessage={setStatusMessage}
        />

        <KickLane
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          fileNames={fileNames}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onUploadKick={(e, isPunch) => void handleUploadKick(e, isPunch)}
          onStatusMessage={setStatusMessage}
        />
      </div>

      <VocalChopModal
        isOpen={isVocalChopOpen}
        initialBarPage={vocalChopInitialPage}
        onClose={() => setIsVocalChopOpen(false)}
        fileNames={fileNames}
        cacheVersion={cacheVersion}
        isPlaying={isPlaying}
        onPlayPause={() => void handlePlayPause()}
        onUploadVocalSource={(e) => void handleUploadVocalChopSource(e)}
        onStatusMessage={setStatusMessage}
      />
    </div>
  );
}