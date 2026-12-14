import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
// import に追加
import { LeadSynthPanel } from './components/LeadSynthPanel';
import { BassSynthPanel } from './components/BassSynthPanel';
import {
  ONE_SHOT_COLOR_PALETTE,
  resolveKickSlots,
  resolveOneShotTrack,
  useProjectStore,
} from './store/useProjectStore';
import { audioBufferCache } from './audio/AudioBufferCache';
import { audioEngine } from './audio/AudioEngine';
import {
  bakeStretchedBuffer,
  ensureProjectStretchedBuffers,
  getClipStretchDescriptor,
  type ClipStretchDescriptor,
} from './audio/TimeStretch';
import { clearOneShotCaches } from './audio/OneShotEngine';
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
import { SectionMarkerBar } from './components/SectionMarkerBar';
import { TimelineCanvas, type SelectedClipRef } from './components/TimelineCanvas';
import { SynthPresetPanel } from './components/SynthPresetPanel';
import { OneShotLane } from './components/OneShotLane';
import { VocalChopModal, VocalChopTrackBar } from './components/VocalChopModal';
import { KickLane } from './components/KickLane';
import { FileDropOverlay, type DropImportTarget } from './components/FileDropOverlay';
import {
  ChannelStripPanel,
  type MixerTrackDescriptor,
} from './components/ChannelStripPanel';
import type { AudioClip, OneShotSample } from './types/project';
import { MidiImportPanel } from './components/MidiImportPanel';
import { TimelineScrollBar } from './components/TimelineScrollBar';
import { AiAssistantPanel } from './components/AiAssistantPanel';

const MIN_PPB = 16;
const MAX_PPB = 160;

export default function App() {
  const project = useProjectStore((s) => s.project);
  const loadProject = useProjectStore((s) => s.loadProject);
  const resetProject = useProjectStore((s) => s.resetProject);
  const addClip = useProjectStore((s) => s.addClip);
  const setKickFile = useProjectStore((s) => s.setKickFile);
  const setKickSlotFile = useProjectStore((s) => s.setKickSlotFile);
  const updateVocalChopTrack = useProjectStore((s) => s.updateVocalChopTrack);
  const addOneShotSample = useProjectStore((s) => s.addOneShotSample);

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
  const [stretchingKeys, setStretchingKeys] = useState<Set<string>>(() => new Set());

  const [pixelsPerBeat, setPixelsPerBeat] = useState(44);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [autoFollow, setAutoFollow] = useState<boolean>(false);
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);

  const [isVocalChopOpen, setIsVocalChopOpen] = useState(false);
  const [vocalChopInitialPage, setVocalChopInitialPage] = useState<number | undefined>(
    undefined
  );

  const isHydratingRef = useRef(true);
  const resyncTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const latestProjectRef = useRef(project);
  latestProjectRef.current = project;

  const kickSlots = useMemo(
    () => resolveKickSlots(project.kickTrack),
    [project.kickTrack]
  );
  const mixerTracks = useMemo<MixerTrackDescriptor[]>(() => {
  const base: MixerTrackDescriptor[] = [
    { key: 'kick', label: 'Kick', accentColor: '#f43f5e' },
    { key: 'bass', label: 'Bass Synth', accentColor: '#10b981' },
    { key: 'lead', label: 'Lead Synth', accentColor: '#38bdf8' },
    { key: 'builtin', label: 'Chords / FX', accentColor: '#c084fc' },
    { key: 'vocalChop', label: 'Vocal Chop', accentColor: '#ec4899' },
    { key: 'oneShot', label: 'One-Shot', accentColor: '#f59e0b' },
  ];
  const stemItems: MixerTrackDescriptor[] = project.stemTracks.map((t) => ({
    key: t.id,
    label: t.name,
    accentColor: '#a855f7',
  }));
  return [...base, ...stemItems];
}, [project.stemTracks]);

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
            'WAV/MP3をウィンドウへドラッグ＆ドロップ、または各トラックから読み込んで制作を開始できます。'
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

  // 3. preserve-pitch クリップの自動事前ベイク（200msデバウンス）
  const requiredStretchDescriptors = useMemo(() => {
    const map = new Map<string, ClipStretchDescriptor>();
    for (const track of project.stemTracks) {
      for (const clip of track.clips) {
        const desc = getClipStretchDescriptor(clip, project.bpm);
        if (desc.needsStretch) {
          map.set(desc.cacheKey, desc);
        }
      }
    }
    return Array.from(map.values());
  }, [project.stemTracks, project.bpm]);

  useEffect(() => {
    const unbaked = requiredStretchDescriptors.filter(
      (desc) =>
        Boolean(audioBufferCache.getBuffer(desc.fileId)) &&
        !audioBufferCache.getStretchedBuffer(desc.cacheKey)
    );
    if (unbaked.length === 0) return;

    let cancelled = false;
    const timerId = window.setTimeout(() => {
      const runBakes = async () => {
        for (const desc of unbaked) {
          if (cancelled) return;
          if (audioBufferCache.getStretchedBuffer(desc.cacheKey)) continue;

          setStretchingKeys((prev) => {
            const next = new Set(prev);
            next.add(desc.cacheKey);
            return next;
          });

          try {
            const baked = await bakeStretchedBuffer(desc, audioBufferCache);
            if (!cancelled && baked) {
              setCacheVersion((v) => v + 1);
              setStatusMessage(
                `タイムストレッチ完了（${desc.rate.toFixed(2)}x / ${
                  desc.pitchSemitones >= 0 ? `+${desc.pitchSemitones}` : desc.pitchSemitones
                }st${desc.formantCompensation ? ' / フォルマント補正ON' : ''}）`
              );
              if (audioEngine.isPlaying) {
                void audioEngine.play(
                  latestProjectRef.current,
                  audioEngine.getCurrentBeat()
                );
              }
            }
          } catch (err) {
            console.error('タイムストレッチ失敗:', err);
            if (!cancelled) {
              setStatusMessage(
                'タイムストレッチ処理に失敗しました（WASM/AudioWorkletの読込状態を確認してください）。'
              );
            }
          } finally {
            setStretchingKeys((prev) => {
              if (!prev.has(desc.cacheKey)) return prev;
              const next = new Set(prev);
              next.delete(desc.cacheKey);
              return next;
            });
          }
        }
      };

      void runBakes();
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [requiredStretchDescriptors, cacheVersion]);

  // 4. 再生終了の検知
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      if (!audioEngine.isPlaying) {
        setIsPlaying(false);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  // 5. 再生中にプロジェクト変更したら120ms後に現在位置から再スケジュール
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

  // グローバルショートカット（Space / Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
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

  // キックWAV（スロット別 A〜D / パンチ）読み込みロジック
  const importKickFile = useCallback(
    async (file: File, options: { isPunch?: boolean; slotId?: string } = {}) => {
      const { isPunch = false, slotId = 'A' } = options;
      try {
        const ctx = audioEngine.getContext();
        const entry = await audioBufferCache.decodeAndStore(ctx, file);
        await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
        setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));
        if (isPunch) {
          setKickFile(entry.fileId, true);
        } else {
          setKickSlotFile(slotId, entry.fileId);
        }
        setCacheVersion((v) => v + 1);
        setStatusMessage(
          isPunch
            ? `パンチWAVを読み込み・保存しました: ${entry.fileName}`
            : `Kick ${slotId} に読み込み・保存しました: ${entry.fileName}`
        );
      } catch (err) {
        console.error(err);
        setStatusMessage('キックWAVのデコードに失敗しました。');
      }
    },
    [setKickFile, setKickSlotFile]
  );

  // 共通のStem WAV読み込みロジック
  const importStemFile = useCallback(
    async (trackId: string, file: File) => {
      try {
        const ctx = audioEngine.getContext();
        const entry = await audioBufferCache.decodeAndStore(ctx, file);
        await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
        setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));

        const currProject = latestProjectRef.current;
        const defaultSourceBpm = 140;
        const estimatedBeats = Math.max(
          4,
          Math.round((entry.buffer.duration / (60 / defaultSourceBpm)) * 4) / 4
        );
        const startBeat = Math.floor(audioEngine.getCurrentBeat());
        const maxRemaining = Math.max(4, currProject.totalBars * 4 - startBeat);

        const newClip: AudioClip = {
          id: crypto.randomUUID(),
          fileId: entry.fileId,
          name: entry.fileName,
          sourceBpm: defaultSourceBpm,
          stretchMode: 'repitch',
          pitchSemitones: 0,
          formantCompensation: trackId === 'stem-vocal',
          startBeat,
          offsetSec: 0,
          durationBeats: Math.min(estimatedBeats, maxRemaining),
          gain: 1.0,
        };
        addClip(trackId, newClip);
        setSelectedClip({ trackId, clipId: newClip.id });

        if (trackId === 'stem-vocal' && !currProject.vocalChopTrack.sourceFileId) {
          updateVocalChopTrack({ sourceFileId: entry.fileId });
        }

        setCacheVersion((v) => v + 1);
        setStatusMessage(
          `ステムを追加・保存しました: ${entry.fileName}（選択クリップ行でBPM・音程維持モード切替可）`
        );
      } catch (err) {
        console.error(err);
        setStatusMessage('音声ファイルのデコードに失敗しました。');
      }
    },
    [addClip, updateVocalChopTrack]
  );

  // 単音サンプラー WAV/MP3 一括読み込みロジック（Step B）
  const importOneShotFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const ctx = audioEngine.getContext();
      let addedCount = 0;
      let colorIdx = resolveOneShotTrack(latestProjectRef.current.oneShotTrack).samples
        .length;

      for (const file of files) {
        try {
          const entry = await audioBufferCache.decodeAndStore(ctx, file);
          await saveAudioFileToDB(entry.fileId, entry.fileName, entry.rawArrayBuffer);
          setFileNames((prev) => ({ ...prev, [entry.fileId]: entry.fileName }));

          const displayName = entry.fileName.replace(/\.[^.]+$/, '') || entry.fileName;
          const sample: OneShotSample = {
            id: crypto.randomUUID(),
            fileId: entry.fileId,
            name: displayName,
            color: ONE_SHOT_COLOR_PALETTE[colorIdx % ONE_SHOT_COLOR_PALETTE.length],
            gain: 1.0,
          };
          addOneShotSample(sample);
          colorIdx += 1;
          addedCount += 1;
        } catch (err) {
          console.error(`単音デコード失敗: ${file.name}`, err);
        }
      }

      if (addedCount > 0) {
        setCacheVersion((v) => v + 1);
        setStatusMessage(
          `単音サンプラーに ${addedCount} 件追加・保存しました（1/4拍グリッドをクリックして配置できます）。`
        );
      } else {
        setStatusMessage('単音ファイルのデコードに失敗しました。');
      }
    },
    [addOneShotSample]
  );

  const handleUploadKickSlot = async (
    slotId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importKickFile(file, { slotId });
    e.target.value = '';
  };

  const handleUploadPunch = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importKickFile(file, { isPunch: true });
    e.target.value = '';
  };

  const handleUploadStem = async (
    trackId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importStemFile(trackId, file);
    e.target.value = '';
  };

  const handleUploadOneShots = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    await importOneShotFiles(files);
    e.target.value = '';
  };

  // 全画面ドロップオーバーレイからの読込ハンドラ
  const handleDropImportAudioFiles = useCallback(
    (files: File[], target: DropImportTarget) => {
      if (files.length === 0) return;
      if (target.kind === 'oneshot') {
        void importOneShotFiles(files);
      } else if (target.kind === 'kick') {
        void importKickFile(files[0], { slotId: target.slotId });
      } else if (target.kind === 'punch') {
        void importKickFile(files[0], { isPunch: true });
      } else {
        void importStemFile(target.trackId, files[0]);
      }
    },
    [importOneShotFiles, importKickFile, importStemFile]
  );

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
    try {
      setStatusMessage('タイムストレッチ済みバッファを確認中...');
      await ensureProjectStretchedBuffers(project, audioBufferCache);
      setCacheVersion((v) => v + 1);

      setStatusMessage('48kHz / 24-bit WAVをレンダリング中...');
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

  const handleExportJson = () => {
    downloadProjectJson(project);
    setStatusMessage(`プロジェクトJSONをエクスポートしました: ${project.name}.json`);
  };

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
      for (const slot of imported.kickTrack.slots ?? []) {
        if (slot.fileId) referencedIds.add(slot.fileId);
      }
      if (imported.vocalChopTrack.sourceFileId) {
        referencedIds.add(imported.vocalChopTrack.sourceFileId);
      }
      for (const sample of imported.oneShotTrack?.samples ?? []) {
        referencedIds.add(sample.fileId);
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
    clearOneShotCaches();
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
          isStretching={stretchingKeys.size > 0}
          statusMessage={statusMessage}
          saveStatus={saveStatus}
          onPlayPause={() => void handlePlayPause()}
          onStop={handleStop}
          onExportWav={(loopOnly) => void handleExportWav(loopOnly)}
          onExportJson={handleExportJson}
          onImportJson={(e) => void handleImportJson(e)}
          onNewProject={() => void handleNewProject()}
        />
        
        <SectionMarkerBar
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onStatusMessage={setStatusMessage}
/>
        <AiAssistantPanel />
        <TimelineCanvas
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          cacheVersion={cacheVersion}
          stretchingKeys={stretchingKeys}
          selectedClip={selectedClip}
          onSelectClip={setSelectedClip}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onSeek={handleSeek}
          onUploadStem={(trackId, e) => void handleUploadStem(trackId, e)}
          onStatusMessage={setStatusMessage}
        />

        <TimelineScrollBar
        totalBars={project.totalBars}
        pixelsPerBeat={pixelsPerBeat}
        scrollLeft={scrollLeft}
        onScrollLeftChange={setScrollLeft}
        autoFollow={autoFollow}
        onAutoFollowChange={setAutoFollow}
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

        <OneShotLane
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          cacheVersion={cacheVersion}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onUploadOneShots={(e) => void handleUploadOneShots(e)}
          onStatusMessage={setStatusMessage}
        />

        <SynthPresetPanel
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onStatusMessage={setStatusMessage}
        />
        {/* SynthPresetPanel のすぐ下などに追加 */}
        <LeadSynthPanel
          pixelsPerBeat={pixelsPerBeat}
          scrollLeft={scrollLeft}
          onScrollLeftChange={handleScrollLeftChange}
          onZoomChange={handleZoomChange}
          onStatusMessage={setStatusMessage}
        />
        <BassSynthPanel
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
          onUploadKickSlot={(slotId, e) => void handleUploadKickSlot(slotId, e)}
          onUploadPunch={(e) => void handleUploadPunch(e)}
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
      <ChannelStripPanel tracks={mixerTracks} />
      <MidiImportPanel onStatusMessage={setStatusMessage} />
      <AiAssistantPanel />

      <FileDropOverlay
        kickSlots={kickSlots}
        stemTracks={project.stemTracks}
        onImportAudioFiles={handleDropImportAudioFiles}
        onStatusMessage={setStatusMessage}
      />
    </div>
  );
}