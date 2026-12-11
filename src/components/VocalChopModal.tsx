import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioBufferCache } from '../audio/AudioBufferCache';
import { audioEngine } from '../audio/AudioEngine';
import type { VocalChopStep, VocalSlice } from '../types/project';

const SLICE_IDS = Array.from({ length: 16 }, (_, i) => `S${i + 1}`);

const SLICE_COLORS: Record<string, string> = {
  S1: '#f43f5e',
  S2: '#ec4899',
  S3: '#d946ef',
  S4: '#a855f7',
  S5: '#8b5cf6',
  S6: '#6366f1',
  S7: '#3b82f6',
  S8: '#0ea5e9',
  S9: '#06b6d4',
  S10: '#14b8a6',
  S11: '#10b981',
  S12: '#22c55e',
  S13: '#84cc16',
  S14: '#eab308',
  S15: '#f59e0b',
  S16: '#f97316',
};

const MIN_SLICE_SEC = 0.02;
const BARS_PER_PAGE = 4;
const BEATS_PER_PAGE = BARS_PER_PAGE * 4; // 16 beats
const STEPS_PER_BAR = 16; // 16分音符 × 16 = 1小節

const getSliceColor = (id: string) => SLICE_COLORS[id] ?? '#ec4899';

const formatSec = (sec: number) => `${sec.toFixed(3)}s`;

// ============================================================================
// メインタイムライン上の Vocal Chop トラックバー（Canvas連動＋モーダル起動）
// ============================================================================
interface VocalChopTrackBarProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  fileNames: Record<string, string>;
  onOpenModal: (initialBarPage?: number) => void;
  onScrollLeftChange: (next: number) => void;
  onZoomChange: (nextPpb: number, anchorX?: number) => void;
}

export const VocalChopTrackBar: React.FC<VocalChopTrackBarProps> = ({
  pixelsPerBeat,
  scrollLeft,
  fileNames,
  onOpenModal,
  onScrollLeftChange,
  onZoomChange,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateVocalChopTrack = useProjectStore((s) => s.updateVocalChopTrack);
  const track = project.vocalChopTrack;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(800);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setCanvasWidth(Math.floor(w));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;
    const height = 64;

    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.floor(canvasWidth * dpr);
      const targetH = Math.floor(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      // 背景
      ctx.fillStyle = '#0f0f14';
      ctx.fillRect(0, 0, canvasWidth, height);

      const totalBeats = project.totalBars * 4;
      const startVisibleBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat));
      const endVisibleBeat = Math.min(
        totalBeats,
        Math.ceil((scrollLeft + canvasWidth) / pixelsPerBeat)
      );

      // 小節・拍グリッド
      for (let b = startVisibleBeat; b <= endVisibleBeat; b++) {
        const x = b * pixelsPerBeat - scrollLeft;
        const isBar = b % 4 === 0;
        const is4Bar = b % 16 === 0;
        ctx.strokeStyle = is4Bar
          ? 'rgba(236, 72, 153, 0.35)'
          : isBar
            ? 'rgba(255,255,255,0.14)'
            : 'rgba(255,255,255,0.05)';
        ctx.lineWidth = is4Bar ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();

        if (is4Bar) {
          ctx.fillStyle = 'rgba(244, 114, 182, 0.7)';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText(`Bar ${b / 4 + 1}`, x + 4, 11);
        }
      }

      // 配置済みチョップステップ描画
      const stepW = Math.max(4, pixelsPerBeat * 0.25 - 1);
      for (const st of track.steps) {
        const x = st.beat * pixelsPerBeat - scrollLeft;
        if (x + stepW < 0 || x > canvasWidth) continue;

        const color = getSliceColor(st.sliceId);
        const h = Math.max(12, Math.round((height - 20) * st.velocity));
        const y = height - 4 - h;

        ctx.fillStyle = color;
        ctx.globalAlpha = track.muted ? 0.3 : 0.88;
        ctx.fillRect(x, y, stepW, h);
        ctx.globalAlpha = 1;

        if (stepW >= 18) {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px ui-monospace, monospace';
          ctx.fillText(st.sliceId, x + 2, y + 10);
        }
      }

      // プレイヘッド
      const playBeat = audioEngine.getCurrentBeat();
      const px = playBeat * pixelsPerBeat - scrollLeft;
      if (px >= 0 && px <= canvasWidth) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [canvasWidth, pixelsPerBeat, scrollLeft, project.totalBars, track.steps, track.muted]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      onZoomChange(pixelsPerBeat * factor, e.clientX - rect.left);
    } else if (Math.abs(e.deltaX) > 0 || e.shiftKey) {
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > 0 ? e.deltaX : e.deltaY;
      onScrollLeftChange(scrollLeft + delta);
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const beat = Math.max(0, (e.clientX - rect.left + scrollLeft) / pixelsPerBeat);
    const barPage = Math.floor(beat / BEATS_PER_PAGE);
    onOpenModal(barPage);
  };

  const sourceName = track.sourceFileId
    ? fileNames[track.sourceFileId] ?? '読込済ソース'
    : '未選択';

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-lg overflow-hidden">
      <div className="flex flex-col md:flex-row">
        {/* 左ヘッダー */}
        <div className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-neutral-800 p-2.5 bg-neutral-900/95 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-fuchsia-500 shrink-0" />
              <span className="text-xs font-bold tracking-wide text-fuchsia-300 uppercase truncate">
                Vocal Chop
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => updateVocalChopTrack({ muted: !track.muted })}
                className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                  track.muted
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                M
              </button>
              <button
                type="button"
                onClick={() => updateVocalChopTrack({ solo: !track.solo })}
                className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                  track.solo
                    ? 'bg-amber-500 text-black'
                    : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                S
              </button>
            </div>
          </div>

          <div className="text-[11px] text-neutral-400 truncate" title={sourceName}>
            Source: <span className="text-neutral-200">{sourceName}</span>
          </div>

          <div className="flex items-center gap-2 text-[10px] text-neutral-400">
            <span className="w-7">Vol</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.01}
              value={track.volume}
              onChange={(e) =>
                updateVocalChopTrack({ volume: parseFloat(e.target.value) })
              }
              className="flex-1 accent-fuchsia-500"
            />
            <span className="w-8 text-right font-mono text-neutral-300">
              {Math.round(track.volume * 100)}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => onOpenModal()}
            className="w-full py-1.5 px-2.5 rounded bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold transition-colors flex items-center justify-between"
          >
            <span>スライサー＆シーケンサーを開く</span>
            <span className="text-[10px] bg-black/30 px-1.5 py-0.5 rounded font-mono">
              {track.slices.length}S / {track.steps.length}st
            </span>
          </button>
        </div>

        {/* 右タイムラインオーバービュー */}
        <div
          ref={containerRef}
          className="flex-1 relative min-h-[64px] cursor-pointer group"
          title="クリックするとその4小節ページのボーカルチョップ・シーケンサーを開きます"
        >
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            onWheel={handleWheel}
            className="block w-full h-[64px]"
          />
          {track.steps.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-neutral-500 group-hover:text-fuchsia-300 transition-colors">
              クリックしてボーカルチョップ・スライサー＆16分ステップシーケンサーを開く
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

// ============================================================================
// Vocal Chop 専用スライサー＆16分ステップシーケンサーモーダル
// ============================================================================
interface VocalChopModalProps {
  isOpen: boolean;
  initialBarPage?: number;
  onClose: () => void;
  fileNames: Record<string, string>;
  cacheVersion: number;
  isPlaying: boolean;
  onPlayPause: () => void;
  onUploadVocalSource: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onStatusMessage: (msg: string) => void;
}

type DragState =
  | {
      mode: 'create';
      anchorSec: number;
      currentSec: number;
      startClientX: number;
      moved: boolean;
    }
  | {
      mode: 'trim-left' | 'trim-right';
      sliceId: string;
      initialStart: number;
      initialEnd: number;
      currentStart: number;
      currentEnd: number;
    }
  | {
      mode: 'move';
      sliceId: string;
      anchorSec: number;
      initialStart: number;
      initialEnd: number;
      currentStart: number;
      currentEnd: number;
      startClientX: number;
      moved: boolean;
    };

export const VocalChopModal: React.FC<VocalChopModalProps> = ({
  isOpen,
  initialBarPage,
  onClose,
  fileNames,
  cacheVersion,
  isPlaying,
  onPlayPause,
  onUploadVocalSource,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateVocalChopTrack = useProjectStore((s) => s.updateVocalChopTrack);
  const upsertVocalSlice = useProjectStore((s) => s.upsertVocalSlice);
  const updateVocalSlice = useProjectStore((s) => s.updateVocalSlice);
  const removeVocalSlice = useProjectStore((s) => s.removeVocalSlice);
  const setVocalSlices = useProjectStore((s) => s.setVocalSlices);
  const upsertVocalChopStep = useProjectStore((s) => s.upsertVocalChopStep);
  const updateVocalChopStep = useProjectStore((s) => s.updateVocalChopStep);
  const removeVocalChopStep = useProjectStore((s) => s.removeVocalChopStep);
  const clearVocalChopStepsInRange = useProjectStore(
    (s) => s.clearVocalChopStepsInRange
  );
  const pasteVocalChopPattern = useProjectStore((s) => s.pasteVocalChopPattern);

  const track = project.vocalChopTrack;
  const totalPages = Math.max(1, Math.ceil(project.totalBars / BARS_PER_PAGE));

  // 選択中スライスID（S1〜S16）
  const [activeSliceId, setActiveSliceId] = useState<string>('S1');
  // シーケンサーページ（4小節単位）
  const [pageIndex, setPageIndex] = useState<number>(0);
  // 選択中ステップの拍位置
  const [selectedStepBeat, setSelectedStepBeat] = useState<number | null>(null);
  // 4小節パターンクリップボード
  const [copiedPattern, setCopiedPattern] = useState<VocalChopStep[] | null>(null);
  // 再生中の現在ステップ（ハイライト表示用）
  const [playingStepBeat, setPlayingStepBeat] = useState<number | null>(null);

  // 波形キャンバス表示状態
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveContainerRef = useRef<HTMLDivElement | null>(null);
  const [waveWidth, setWaveWidth] = useState(960);
  const [zoom, setZoom] = useState(1);
  const [viewStartSec, setViewStartSec] = useState(0);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string>('crosshair');

  // 初期ページ反映
  useEffect(() => {
    if (isOpen && initialBarPage !== undefined) {
      setPageIndex(Math.max(0, Math.min(totalPages - 1, initialBarPage)));
    }
  }, [isOpen, initialBarPage, totalPages]);

  // Escapeキーでモーダルを閉じる
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // 再生中の現在16分ステップ追従
  useEffect(() => {
    if (!isOpen || !isPlaying) {
      setPlayingStepBeat(null);
      return;
    }
    let rafId = 0;
    const tick = () => {
      if (audioEngine.isPlaying) {
        const beat = audioEngine.getCurrentBeat();
        setPlayingStepBeat(Math.floor(beat * 4) / 4);
      } else {
        setPlayingStepBeat(null);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen, isPlaying]);

  // 読み込み済み音声ファイル一覧（UVR Vocalステム由来ファイルを優先表示）
  const availableSources = useMemo(() => {
    void cacheVersion;
    const entries = audioBufferCache.getAllEntries();
    const vocalStemFileIds = new Set<string>();
    const vocalTrack = project.stemTracks.find((t) =>
      t.name.toLowerCase().includes('vocal')
    );
    if (vocalTrack) {
      for (const clip of vocalTrack.clips) {
        vocalStemFileIds.add(clip.fileId);
      }
    }
    return entries
      .map((entry) => ({
        fileId: entry.fileId,
        fileName: fileNames[entry.fileId] ?? entry.fileName,
        duration: entry.buffer.duration,
        isVocalStem: vocalStemFileIds.has(entry.fileId),
      }))
      .sort((a, b) => Number(b.isVocalStem) - Number(a.isVocalStem));
  }, [cacheVersion, fileNames, project.stemTracks]);

  const sourceBuffer = useMemo(() => {
    void cacheVersion;
    return audioBufferCache.getBuffer(track.sourceFileId);
  }, [cacheVersion, track.sourceFileId]);

  const totalDuration = sourceBuffer?.duration ?? 0;
  const visibleDuration = totalDuration > 0 ? totalDuration / zoom : 1;

  // ソース切替時にズーム初期化
  useEffect(() => {
    setZoom(1);
    setViewStartSec(0);
    setDragState(null);
  }, [track.sourceFileId]);

  // ビュー範囲の安全なクランプ
  const clampedViewStart = useMemo(() => {
    if (totalDuration <= 0) return 0;
    return Math.max(0, Math.min(Math.max(0, totalDuration - visibleDuration), viewStartSec));
  }, [totalDuration, visibleDuration, viewStartSec]);

  const sliceMap = useMemo(() => {
    const map = new Map<string, VocalSlice>();
    for (const s of track.slices) map.set(s.id, s);
    return map;
  }, [track.slices]);

  const selectedSlice = sliceMap.get(activeSliceId) ?? null;

  // ステップ検索マップ（現在ページ用）
  const pageStartBeat = pageIndex * BEATS_PER_PAGE;
  const pageEndBeat = Math.min(project.totalBars * 4, pageStartBeat + BEATS_PER_PAGE);

  const stepMap = useMemo(() => {
    const map = new Map<number, VocalChopStep>();
    for (const st of track.steps) {
      const q = Math.round(st.beat * 4) / 4;
      map.set(q, st);
    }
    return map;
  }, [track.steps]);

  const selectedStep =
    selectedStepBeat !== null ? stepMap.get(selectedStepBeat) ?? null : null;

  // 波形キャンバス幅監視
  useEffect(() => {
    if (!isOpen) return;
    const el = waveContainerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWaveWidth(Math.floor(w));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [isOpen]);

  // 座標 <-> 秒変換
  const secToX = useCallback(
    (sec: number) => {
      if (visibleDuration <= 0) return 0;
      return ((sec - clampedViewStart) / visibleDuration) * waveWidth;
    },
    [clampedViewStart, visibleDuration, waveWidth]
  );

  const xToSec = useCallback(
    (x: number) => {
      if (totalDuration <= 0 || waveWidth <= 0) return 0;
      const sec = clampedViewStart + (x / waveWidth) * visibleDuration;
      return Math.max(0, Math.min(totalDuration, sec));
    },
    [clampedViewStart, totalDuration, visibleDuration, waveWidth]
  );

  // ドラッグ中のリアルタイムスライス表示配列
  const displaySlices = useMemo(() => {
    if (!dragState || dragState.mode === 'create') return track.slices;
    return track.slices.map((s) =>
      s.id === dragState.sliceId
        ? { ...s, startSec: dragState.currentStart, endSec: dragState.currentEnd }
        : s
    );
  }, [track.slices, dragState]);

  // 波形＋スライス領域のCanvas描画
  useEffect(() => {
    if (!isOpen) return;
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const height = 188;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(waveWidth * dpr);
    const targetH = Math.floor(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 背景
    ctx.fillStyle = '#09090d';
    ctx.fillRect(0, 0, waveWidth, height);

    const rulerH = 20;
    const waveTop = rulerH;
    const waveH = height - rulerH;
    const centerY = waveTop + waveH / 2;

    // 時間ルーラー
    ctx.fillStyle = '#14141d';
    ctx.fillRect(0, 0, waveWidth, rulerH);
    ctx.strokeStyle = '#272734';
    ctx.beginPath();
    ctx.moveTo(0, rulerH);
    ctx.lineTo(waveWidth, rulerH);
    ctx.stroke();

    if (!sourceBuffer || !track.sourceFileId) {
      ctx.fillStyle = '#71717a';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        '上部から読み込み済みのUVRボーカルWAVを選択するか、新規WAVを読み込んでください',
        waveWidth / 2,
        centerY
      );
      ctx.restore();
      return;
    }

    // ルーラー目盛り計算
    const rawStep = visibleDuration / Math.max(4, waveWidth / 90);
    const niceSteps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
    const gridSec = niceSteps.find((s) => s >= rawStep) ?? 60;
    const firstTick = Math.ceil(clampedViewStart / gridSec) * gridSec;

    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    for (let t = firstTick; t <= clampedViewStart + visibleDuration; t += gridSec) {
      const x = secToX(t);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.moveTo(x, rulerH);
      ctx.lineTo(x, height);
      ctx.stroke();

      ctx.fillStyle = '#a1a1aa';
      ctx.fillText(`${t.toFixed(gridSec < 1 ? 2 : 1)}s`, x + 3, 13);
    }

    // センターライン
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(waveWidth, centerY);
    ctx.stroke();

    // ピークデータによる高速波形描画
    const samplesPerPixel = (visibleDuration * sourceBuffer.sampleRate) / waveWidth;
    const peaks = audioBufferCache.getWaveformPeaks(
      track.sourceFileId,
      samplesPerPixel
    );
    if (peaks) {
      const halfAmp = waveH * 0.44;
      ctx.fillStyle = '#e879f9';
      const sr = sourceBuffer.sampleRate;

      for (let x = 0; x < waveWidth; x++) {
        const s0 = clampedViewStart + (x / waveWidth) * visibleDuration;
        const s1 = clampedViewStart + ((x + 1) / waveWidth) * visibleDuration;
        const i0 = Math.max(0, Math.floor((s0 * sr) / peaks.samplesPerPeak));
        const i1 = Math.min(
          peaks.length - 1,
          Math.ceil((s1 * sr) / peaks.samplesPerPeak)
        );
        let lo = 0;
        let hi = 0;
        for (let i = i0; i <= i1; i++) {
          if (peaks.min[i] < lo) lo = peaks.min[i];
          if (peaks.max[i] > hi) hi = peaks.max[i];
        }
        const yTop = centerY - hi * halfAmp;
        const yBot = centerY - lo * halfAmp;
        ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
      }
    }

    // 各スライス領域オーバーレイ
    for (const slice of displaySlices) {
      const x1 = secToX(slice.startSec);
      const x2 = secToX(slice.endSec);
      if (x2 < 0 || x1 > waveWidth) continue;

      const drawX = Math.max(0, x1);
      const drawW = Math.min(waveWidth, x2) - drawX;
      const color = getSliceColor(slice.id);
      const isSelected = slice.id === activeSliceId;

      ctx.fillStyle = color;
      ctx.globalAlpha = isSelected ? 0.34 : 0.19;
      ctx.fillRect(drawX, waveTop, Math.max(1, drawW), waveH);
      ctx.globalAlpha = 1;

      // 境界線＆トリムハンドル
      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? 2 : 1.25;
      ctx.strokeRect(x1 + 0.5, waveTop + 0.5, Math.max(1, x2 - x1 - 1), waveH - 1);

      // 左右ハンドル摘まみ
      if (isSelected) {
        ctx.fillStyle = color;
        ctx.fillRect(x1 - 3, centerY - 16, 6, 32);
        ctx.fillRect(x2 - 3, centerY - 16, 6, 32);
      }

      // ラベルバッジ
      const badgeLabel = `${slice.id}${slice.reverse ? ' ◀' : ''}${
        slice.semitoneOffset !== 0
          ? ` ${slice.semitoneOffset > 0 ? '+' : ''}${slice.semitoneOffset}`
          : ''
      }`;
      ctx.font = 'bold 10px ui-monospace, monospace';
      const labelW = ctx.measureText(badgeLabel).width + 8;
      const badgeX = Math.max(2, Math.min(waveWidth - labelW - 2, x1 + 2));

      ctx.fillStyle = isSelected ? color : 'rgba(15, 15, 22, 0.85)';
      ctx.fillRect(badgeX, waveTop + 4, labelW, 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(badgeLabel, badgeX + 4, waveTop + 15);
    }

    // 新規範囲ドラッグ中のプレビュー矩形
    if (dragState && dragState.mode === 'create' && dragState.moved) {
      const a = Math.min(dragState.anchorSec, dragState.currentSec);
      const b = Math.max(dragState.anchorSec, dragState.currentSec);
      const x1 = secToX(a);
      const x2 = secToX(b);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
      ctx.fillRect(x1, waveTop, Math.max(2, x2 - x1), waveH);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1, waveTop, Math.max(2, x2 - x1), waveH);
    }

    ctx.restore();
  }, [
    isOpen,
    waveWidth,
    sourceBuffer,
    track.sourceFileId,
    clampedViewStart,
    visibleDuration,
    displaySlices,
    activeSliceId,
    dragState,
    secToX,
  ]);

  // 次に登録すべきスライススロットIDを決定（選択スロットが空ならそこ、埋まっていれば最初の空き、満杯なら選択中スロット）
  const pickTargetSliceId = useCallback((): string => {
    if (!sliceMap.has(activeSliceId)) return activeSliceId;
    const firstEmpty = SLICE_IDS.find((id) => !sliceMap.has(id));
    return firstEmpty ?? activeSliceId;
  }, [activeSliceId, sliceMap]);

  // スライス試聴
  const auditionSlice = useCallback(
    (slice: VocalSlice, overrideSemitone = 0, velocity = 1.0) => {
      void audioEngine.previewVocalSlice(project, slice, overrideSemitone, velocity);
    },
    [project]
  );

  // 波形上のヒットテスト
  const hitTestSlice = useCallback(
    (mouseX: number): { slice: VocalSlice; zone: 'left' | 'right' | 'body' } | null => {
      const handleRadius = 7;
      // 選択中スライスを最優先で判定
      const ordered = [...track.slices].sort((a, b) =>
        a.id === activeSliceId ? -1 : b.id === activeSliceId ? 1 : 0
      );

      for (const s of ordered) {
        const x1 = secToX(s.startSec);
        const x2 = secToX(s.endSec);
        if (Math.abs(mouseX - x1) <= handleRadius) {
          return { slice: s, zone: 'left' };
        }
        if (Math.abs(mouseX - x2) <= handleRadius) {
          return { slice: s, zone: 'right' };
        }
        if (mouseX > x1 && mouseX < x2) {
          return { slice: s, zone: 'body' };
        }
      }
      return null;
    },
    [track.slices, activeSliceId, secToX]
  );

  const handleWavePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!sourceBuffer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const sec = xToSec(x);
    const hit = hitTestSlice(x);

    if (hit && !e.shiftKey) {
      setActiveSliceId(hit.slice.id);
      if (hit.zone === 'left') {
        setDragState({
          mode: 'trim-left',
          sliceId: hit.slice.id,
          initialStart: hit.slice.startSec,
          initialEnd: hit.slice.endSec,
          currentStart: hit.slice.startSec,
          currentEnd: hit.slice.endSec,
        });
      } else if (hit.zone === 'right') {
        setDragState({
          mode: 'trim-right',
          sliceId: hit.slice.id,
          initialStart: hit.slice.startSec,
          initialEnd: hit.slice.endSec,
          currentStart: hit.slice.startSec,
          currentEnd: hit.slice.endSec,
        });
      } else {
        setDragState({
          mode: 'move',
          sliceId: hit.slice.id,
          anchorSec: sec,
          initialStart: hit.slice.startSec,
          initialEnd: hit.slice.endSec,
          currentStart: hit.slice.startSec,
          currentEnd: hit.slice.endSec,
          startClientX: e.clientX,
          moved: false,
        });
      }
      return;
    }

    // 空き領域またはShift+クリック → 新規スライス作成ドラッグ開始
    setDragState({
      mode: 'create',
      anchorSec: sec,
      currentSec: sec,
      startClientX: e.clientX,
      moved: false,
    });
  };

  const handleWavePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!sourceBuffer) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const sec = xToSec(x);

    if (!dragState) {
      const hit = hitTestSlice(x);
      if (!hit) {
        setHoverCursor('crosshair');
      } else if (hit.zone === 'left' || hit.zone === 'right') {
        setHoverCursor('ew-resize');
      } else {
        setHoverCursor('grab');
      }
      return;
    }

    if (dragState.mode === 'create') {
      const moved = dragState.moved || Math.abs(e.clientX - dragState.startClientX) > 4;
      setDragState({ ...dragState, currentSec: sec, moved });
    } else if (dragState.mode === 'trim-left') {
      const nextStart = Math.max(0, Math.min(dragState.initialEnd - MIN_SLICE_SEC, sec));
      setDragState({ ...dragState, currentStart: nextStart });
    } else if (dragState.mode === 'trim-right') {
      const nextEnd = Math.min(
        totalDuration,
        Math.max(dragState.initialStart + MIN_SLICE_SEC, sec)
      );
      setDragState({ ...dragState, currentEnd: nextEnd });
    } else if (dragState.mode === 'move') {
      const moved = dragState.moved || Math.abs(e.clientX - dragState.startClientX) > 4;
      const len = dragState.initialEnd - dragState.initialStart;
      const delta = sec - dragState.anchorSec;
      const nextStart = Math.max(
        0,
        Math.min(totalDuration - len, dragState.initialStart + delta)
      );
      setDragState({
        ...dragState,
        currentStart: nextStart,
        currentEnd: nextStart + len,
        moved,
      });
    }
  };

  const handleWavePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragState || !sourceBuffer) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (dragState.mode === 'create') {
      const targetId = pickTargetSliceId();
      const existing = sliceMap.get(targetId);
      let startSec: number;
      let endSec: number;

      if (dragState.moved) {
        startSec = Math.min(dragState.anchorSec, dragState.currentSec);
        endSec = Math.max(dragState.anchorSec, dragState.currentSec);
        if (endSec - startSec < MIN_SLICE_SEC) {
          endSec = Math.min(totalDuration, startSec + Math.max(0.15, 60 / project.bpm));
        }
      } else {
        // 単発クリック時は現在BPMの1拍分（約0.3s）で即スライス登録
        const defaultLen = Math.max(0.12, Math.min(0.6, 60 / project.bpm));
        startSec = Math.min(dragState.anchorSec, Math.max(0, totalDuration - MIN_SLICE_SEC));
        endSec = Math.min(totalDuration, startSec + defaultLen);
      }

      const nextSlice: VocalSlice = {
        id: targetId,
        startSec,
        endSec,
        semitoneOffset: existing?.semitoneOffset ?? 0,
        reverse: existing?.reverse ?? false,
        gain: existing?.gain ?? 1.0,
      };
      upsertVocalSlice(nextSlice);
      setActiveSliceId(targetId);
      auditionSlice(nextSlice);
      onStatusMessage(
        `スライス ${targetId} を登録しました（${formatSec(startSec)} 〜 ${formatSec(endSec)}）`
      );
    } else if (dragState.mode === 'trim-left' || dragState.mode === 'trim-right') {
      updateVocalSlice(dragState.sliceId, {
        startSec: dragState.currentStart,
        endSec: dragState.currentEnd,
      });
      const base = sliceMap.get(dragState.sliceId);
      if (base) {
        auditionSlice({
          ...base,
          startSec: dragState.currentStart,
          endSec: dragState.currentEnd,
        });
      }
    } else if (dragState.mode === 'move') {
      const base = sliceMap.get(dragState.sliceId);
      if (dragState.moved) {
        updateVocalSlice(dragState.sliceId, {
          startSec: dragState.currentStart,
          endSec: dragState.currentEnd,
        });
        if (base) {
          auditionSlice({
            ...base,
            startSec: dragState.currentStart,
            endSec: dragState.currentEnd,
          });
        }
      } else if (base) {
        auditionSlice(base);
      }
    }

    setDragState(null);
  };

  const handleWaveWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!sourceBuffer) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;

    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const deltaPx = Math.abs(e.deltaX) > 0 ? e.deltaX : e.deltaY;
      const deltaSec = (deltaPx / waveWidth) * visibleDuration;
      setViewStartSec(
        Math.max(0, Math.min(totalDuration - visibleDuration, clampedViewStart + deltaSec))
      );
      return;
    }

    const secAtCursor = xToSec(x);
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    const nextZoom = Math.max(1, Math.min(32, zoom * factor));
    const nextVisible = totalDuration / nextZoom;
    const cursorRatio = x / waveWidth;
    const nextStart = Math.max(
      0,
      Math.min(totalDuration - nextVisible, secAtCursor - cursorRatio * nextVisible)
    );
    setZoom(nextZoom);
    setViewStartSec(nextStart);
  };

  // 表示範囲の自動等分スライス（8分割 / 16分割）
  const handleAutoSlice = (count: 8 | 16) => {
    if (!sourceBuffer || visibleDuration < count * MIN_SLICE_SEC) return;
    const segLen = visibleDuration / count;
    const created: VocalSlice[] = Array.from({ length: count }, (_, i) => ({
      id: `S${i + 1}`,
      startSec: clampedViewStart + i * segLen,
      endSec: clampedViewStart + (i + 1) * segLen,
      semitoneOffset: 0,
      reverse: false,
      gain: 1.0,
    }));
    setVocalSlices(created);
    setActiveSliceId('S1');
    auditionSlice(created[0]);
    onStatusMessage(`表示範囲を ${count} 個のスライス（S1〜S${count}）へ自動分割しました。`);
  };

  // シーケンサーセルクリック
  const handleStepCellClick = (beat: number) => {
    const qBeat = Math.round(beat * 4) / 4;
    const existing = stepMap.get(qBeat);
    const activeSlice = sliceMap.get(activeSliceId);

    if (existing) {
      if (activeSlice && existing.sliceId !== activeSlice.id) {
        // 別のスライスを選択中なら差し替え
        updateVocalChopStep(qBeat, { sliceId: activeSlice.id });
        setSelectedStepBeat(qBeat);
        auditionSlice(activeSlice, existing.semitoneOffset, existing.velocity);
      } else if (selectedStepBeat === qBeat) {
        // 同じセルを再クリックしたら解除
        removeVocalChopStep(qBeat);
        setSelectedStepBeat(null);
      } else {
        // まず編集対象として選択＆試聴
        setSelectedStepBeat(qBeat);
        const s = sliceMap.get(existing.sliceId);
        if (s) auditionSlice(s, existing.semitoneOffset, existing.velocity);
      }
      return;
    }

    // 空セルに現在アクティブなスライスを割り当て
    const targetSlice = activeSlice ?? track.slices[0];
    if (!targetSlice) {
      onStatusMessage('先に上部の波形をクリックまたはドラッグしてスライス（S1〜S16）を登録してください。');
      return;
    }
    if (targetSlice.id !== activeSliceId) {
      setActiveSliceId(targetSlice.id);
    }

    const newStep: VocalChopStep = {
      beat: qBeat,
      sliceId: targetSlice.id,
      semitoneOffset: 0,
      velocity: 1.0,
    };
    upsertVocalChopStep(newStep);
    setSelectedStepBeat(qBeat);
    auditionSlice(targetSlice, 0, 1.0);
  };

  const handleStepCellContextMenu = (
    e: React.MouseEvent,
    beat: number
  ) => {
    e.preventDefault();
    const qBeat = Math.round(beat * 4) / 4;
    removeVocalChopStep(qBeat);
    if (selectedStepBeat === qBeat) setSelectedStepBeat(null);
  };

  const handleStepCellWheel = (e: React.WheelEvent, beat: number) => {
    const qBeat = Math.round(beat * 4) / 4;
    const existing = stepMap.get(qBeat);
    if (!existing) return;
    e.preventDefault();
    setSelectedStepBeat(qBeat);

    if (e.shiftKey) {
      const delta = e.deltaY < 0 ? 0.05 : -0.05;
      updateVocalChopStep(qBeat, {
        velocity: Math.max(0.05, Math.min(1.0, Math.round((existing.velocity + delta) * 20) / 20)),
      });
    } else {
      const delta = e.deltaY < 0 ? 1 : -1;
      const nextPitch = Math.max(-12, Math.min(12, existing.semitoneOffset + delta));
      updateVocalChopStep(qBeat, { semitoneOffset: nextPitch });
      const s = sliceMap.get(existing.sliceId);
      if (s) auditionSlice(s, nextPitch, existing.velocity);
    }
  };

  // 4小節パターンコピー＆ペースト
  const handleCopyPage = () => {
    const rel = track.steps
      .filter((st) => st.beat >= pageStartBeat - 0.001 && st.beat < pageEndBeat - 0.001)
      .map((st) => ({
        ...st,
        beat: Math.round((st.beat - pageStartBeat) * 4) / 4,
      }));
    setCopiedPattern(rel);
    onStatusMessage(
      `Bar ${pageIndex * BARS_PER_PAGE + 1}〜${pageIndex * BARS_PER_PAGE + BARS_PER_PAGE} の ${rel.length} ステップをコピーしました。`
    );
  };

  const handlePastePage = () => {
    if (!copiedPattern) return;
    pasteVocalChopPattern(pageStartBeat, BEATS_PER_PAGE, copiedPattern);
    onStatusMessage(
      `Bar ${pageIndex * BARS_PER_PAGE + 1}〜${pageIndex * BARS_PER_PAGE + BARS_PER_PAGE} へ貼り付けました。`
    );
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 md:p-4">
      <div className="w-full max-w-[1380px] max-h-[95vh] bg-neutral-950 border border-neutral-700 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* 1. ヘッダー＆ソース・エフェクト設定 */}
        <div className="px-4 py-2.5 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-fuchsia-500" />
              <h2 className="text-sm font-bold text-neutral-100 tracking-wide">
                Vocal Chop Slicer &amp; 16th Sequencer
              </h2>
            </div>

            {/* ソースWAV選択 */}
            <div className="flex items-center gap-1.5">
              <select
                value={track.sourceFileId ?? ''}
                onChange={(e) =>
                  updateVocalChopTrack({
                    sourceFileId: e.target.value || null,
                  })
                }
                className="bg-neutral-950 border border-neutral-700 rounded px-2 py-1 text-xs text-neutral-100 max-w-[240px]"
              >
                <option value="">-- UVRボーカルWAVを選択 --</option>
                {availableSources.map((src) => (
                  <option key={src.fileId} value={src.fileId}>
                    {src.isVocalStem ? '[Vocal] ' : ''}
                    {src.fileName} ({src.duration.toFixed(1)}s)
                  </option>
                ))}
              </select>

              <label className="cursor-pointer px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-xs text-fuchsia-300 font-semibold">
                + WAV読込
                <input
                  type="file"
                  accept="audio/*"
                  onChange={onUploadVocalSource}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPlayPause}
              className={`px-3 py-1 rounded text-xs font-bold ${
                isPlaying
                  ? 'bg-amber-500 text-black hover:bg-amber-400'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {isPlaying ? '⏸ 一時停止' : '▶ 全体再生 (Space)'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-bold"
            >
              閉じる (Esc)
            </button>
          </div>
        </div>

        {/* トラック専用FXバー（HPF 250Hz〜 / Reverb / Ducking / Vol / M / S） */}
        <div className="px-4 py-2 bg-neutral-900/60 border-b border-neutral-800 flex flex-wrap items-center gap-4 text-[11px]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => updateVocalChopTrack({ muted: !track.muted })}
              className={`px-2 py-0.5 rounded font-bold ${
                track.muted ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300'
              }`}
            >
              M
            </button>
            <button
              type="button"
              onClick={() => updateVocalChopTrack({ solo: !track.solo })}
              className={`px-2 py-0.5 rounded font-bold ${
                track.solo ? 'bg-amber-500 text-black' : 'bg-neutral-800 text-neutral-300'
              }`}
            >
              S
            </button>
          </div>

          <label className="flex items-center gap-2">
            <span className="text-neutral-400">Vol</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.01}
              value={track.volume}
              onChange={(e) =>
                updateVocalChopTrack({ volume: parseFloat(e.target.value) })
              }
              className="w-20 accent-fuchsia-500"
            />
            <span className="font-mono text-neutral-200 w-9">
              {Math.round(track.volume * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-neutral-400">HPF (250Hz〜)</span>
            <input
              type="range"
              min={250}
              max={2400}
              step={10}
              value={Math.max(250, track.highpassHz)}
              onChange={(e) =>
                updateVocalChopTrack({ highpassHz: parseInt(e.target.value, 10) })
              }
              className="w-24 accent-sky-400"
            />
            <span className="font-mono text-sky-300 w-14">
              {Math.max(250, Math.round(track.highpassHz))}Hz
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-neutral-400">Reverb Mix</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={track.reverbMix}
              onChange={(e) =>
                updateVocalChopTrack({ reverbMix: parseFloat(e.target.value) })
              }
              className="w-24 accent-purple-400"
            />
            <span className="font-mono text-purple-300 w-9">
              {Math.round(track.reverbMix * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-neutral-400">Ducking</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={track.duckingAmount}
              onChange={(e) =>
                updateVocalChopTrack({ duckingAmount: parseFloat(e.target.value) })
              }
              className="w-24 accent-amber-400"
            />
            <span className="font-mono text-amber-300 w-9">
              {Math.round(track.duckingAmount * 100)}%
            </span>
          </label>

          <span className="ml-auto text-[10px] text-neutral-500">
            FX: HPF → Strong Comp → Procedural Stereo IR Reverb → Kick Ducking（前後7msフェード適用）
          </span>
        </div>

        {/* スクロール可能ボディ */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* 2. 波形スライサー部 */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-neutral-300">
                <span className="font-bold text-fuchsia-300">波形スライサー</span>
                <span className="text-[11px] text-neutral-400">
                  クリック／範囲ドラッグで S1〜S16 登録・左右端ドラッグで微調整・ホイールでズーム
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!sourceBuffer}
                  onClick={() => handleAutoSlice(8)}
                  className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-[11px] text-neutral-200"
                >
                  表示範囲を8分割
                </button>
                <button
                  type="button"
                  disabled={!sourceBuffer}
                  onClick={() => handleAutoSlice(16)}
                  className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-[11px] text-neutral-200"
                >
                  表示範囲を16分割
                </button>
                <button
                  type="button"
                  disabled={track.slices.length === 0}
                  onClick={() => setVocalSlices([])}
                  className="px-2 py-0.5 rounded bg-red-950/70 hover:bg-red-900/80 disabled:opacity-40 text-[11px] text-red-300"
                >
                  全スライス消去
                </button>
              </div>
            </div>

            {/* Canvas波形エリア */}
            <div
              ref={waveContainerRef}
              className="w-full rounded border border-neutral-800 overflow-hidden select-none"
            >
              <canvas
                ref={waveCanvasRef}
                onPointerDown={handleWavePointerDown}
                onPointerMove={handleWavePointerMove}
                onPointerUp={handleWavePointerUp}
                onWheel={handleWaveWheel}
                style={{ cursor: hoverCursor }}
                className="block w-full h-[188px]"
              />
            </div>

            {/* ズーム＆パンバー */}
            {sourceBuffer && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-400">
                <label className="flex items-center gap-1.5">
                  <span>ズーム</span>
                  <input
                    type="range"
                    min={1}
                    max={32}
                    step={0.25}
                    value={zoom}
                    onChange={(e) => setZoom(parseFloat(e.target.value))}
                    className="w-28 accent-fuchsia-500"
                  />
                  <span className="font-mono text-neutral-200 w-10">
                    {zoom.toFixed(1)}x
                  </span>
                </label>

                <label className="flex-1 flex items-center gap-2 min-w-[180px]">
                  <span>スクロール</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.001, totalDuration - visibleDuration)}
                    step={0.01}
                    disabled={zoom <= 1.01}
                    value={clampedViewStart}
                    onChange={(e) => setViewStartSec(parseFloat(e.target.value))}
                    className="flex-1 accent-neutral-400 disabled:opacity-40"
                  />
                  <span className="font-mono text-neutral-300">
                    {clampedViewStart.toFixed(2)}s -{' '}
                    {(clampedViewStart + visibleDuration).toFixed(2)}s /{' '}
                    {totalDuration.toFixed(2)}s
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* 3. スライスバンク（S1〜S16）＆ 個別パラメータ編集 */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 space-y-2.5">
            {/* 16パッド */}
            <div className="grid grid-cols-4 sm:grid-cols-8 lg:grid-cols-16 gap-1.5">
              {SLICE_IDS.map((id) => {
                const slice = sliceMap.get(id);
                const isSelected = activeSliceId === id;
                const color = getSliceColor(id);

                return (
                  <div
                    key={id}
                    onClick={() => {
                      setActiveSliceId(id);
                      if (slice) auditionSlice(slice);
                    }}
                    style={{
                      borderColor: isSelected
                        ? color
                        : slice
                          ? `${color}88`
                          : '#262626',
                      backgroundColor: isSelected
                        ? `${color}30`
                        : slice
                          ? `${color}15`
                          : '#111116',
                    }}
                    className="cursor-pointer rounded border px-1.5 py-1 flex flex-col justify-between min-h-[46px] transition-colors select-none"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="text-[11px] font-bold font-mono"
                        style={{ color: slice ? color : '#71717a' }}
                      >
                        {id}
                      </span>
                      {slice && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveSliceId(id);
                            auditionSlice(slice);
                          }}
                          title={`${id} を試聴`}
                          className="text-[10px] px-1 rounded bg-black/40 hover:bg-black/70 text-white"
                        >
                          ▶
                        </button>
                      )}
                    </div>
                    <div className="text-[9px] font-mono text-neutral-300 truncate">
                      {slice ? (
                        <>
                          {slice.reverse ? 'REV ' : ''}
                          {slice.semitoneOffset !== 0
                            ? `${slice.semitoneOffset > 0 ? '+' : ''}${slice.semitoneOffset}st`
                            : `${Math.round((slice.endSec - slice.startSec) * 1000)}ms`}
                        </>
                      ) : (
                        <span className="text-neutral-600">空き</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 選択中スライスの詳細エディタ */}
            {selectedSlice ? (
              <div className="p-2.5 rounded bg-neutral-950 border border-neutral-800 flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 rounded font-mono font-bold text-white"
                    style={{ backgroundColor: getSliceColor(selectedSlice.id) }}
                  >
                    {selectedSlice.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => auditionSlice(selectedSlice)}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
                  >
                    ▶ 試聴
                  </button>
                </div>

                {/* 開始微調整 */}
                <div className="flex items-center gap-1">
                  <span className="text-neutral-400">開始</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalSlice(selectedSlice.id, {
                        startSec: Math.max(0, selectedSlice.startSec - 0.01),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono text-[10px]"
                  >
                    -10ms
                  </button>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, selectedSlice.endSec - MIN_SLICE_SEC)}
                    step={0.005}
                    value={Number(selectedSlice.startSec.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val)) {
                        updateVocalSlice(selectedSlice.id, {
                          startSec: Math.max(
                            0,
                            Math.min(selectedSlice.endSec - MIN_SLICE_SEC, val)
                          ),
                        });
                      }
                    }}
                    className="w-20 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-right"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalSlice(selectedSlice.id, {
                        startSec: Math.min(
                          selectedSlice.endSec - MIN_SLICE_SEC,
                          selectedSlice.startSec + 0.01
                        ),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono text-[10px]"
                  >
                    +10ms
                  </button>
                </div>

                {/* 終了微調整 */}
                <div className="flex items-center gap-1">
                  <span className="text-neutral-400">終了</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalSlice(selectedSlice.id, {
                        endSec: Math.max(
                          selectedSlice.startSec + MIN_SLICE_SEC,
                          selectedSlice.endSec - 0.01
                        ),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono text-[10px]"
                  >
                    -10ms
                  </button>
                  <input
                    type="number"
                    min={selectedSlice.startSec + MIN_SLICE_SEC}
                    max={totalDuration || 999}
                    step={0.005}
                    value={Number(selectedSlice.endSec.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val)) {
                        updateVocalSlice(selectedSlice.id, {
                          endSec: Math.min(
                            totalDuration || val,
                            Math.max(selectedSlice.startSec + MIN_SLICE_SEC, val)
                          ),
                        });
                      }
                    }}
                    className="w-20 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-right"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalSlice(selectedSlice.id, {
                        endSec: Math.min(
                          totalDuration || selectedSlice.endSec + 0.01,
                          selectedSlice.endSec + 0.01
                        ),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono text-[10px]"
                  >
                    +10ms
                  </button>
                  <span className="text-[10px] font-mono text-neutral-500">
                    ({Math.round((selectedSlice.endSec - selectedSlice.startSec) * 1000)}ms)
                  </span>
                </div>

                {/* 個別ピッチシフト (-12 ~ +12) */}
                <div className="flex items-center gap-1.5">
                  <span className="text-neutral-400">Pitch</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={selectedSlice.semitoneOffset}
                    onChange={(e) =>
                      updateVocalSlice(selectedSlice.id, {
                        semitoneOffset: parseInt(e.target.value, 10),
                      })
                    }
                    className="w-24 accent-fuchsia-500"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalSlice(selectedSlice.id, { semitoneOffset: 0 })
                    }
                    title="0半音へリセット"
                    className="w-11 text-center font-mono bg-neutral-900 border border-neutral-700 rounded py-0.5 text-fuchsia-300"
                  >
                    {selectedSlice.semitoneOffset > 0
                      ? `+${selectedSlice.semitoneOffset}`
                      : selectedSlice.semitoneOffset}
                    st
                  </button>
                </div>

                {/* リバースON/OFF */}
                <button
                  type="button"
                  onClick={() => {
                    const nextRev = !selectedSlice.reverse;
                    updateVocalSlice(selectedSlice.id, { reverse: nextRev });
                    auditionSlice({ ...selectedSlice, reverse: nextRev });
                  }}
                  className={`px-2.5 py-1 rounded font-bold text-xs ${
                    selectedSlice.reverse
                      ? 'bg-amber-500 text-black'
                      : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                  }`}
                >
                  ◀ Reverse: {selectedSlice.reverse ? 'ON' : 'OFF'}
                </button>

                {/* ゲイン */}
                <label className="flex items-center gap-1.5">
                  <span className="text-neutral-400">Gain</span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={selectedSlice.gain}
                    onChange={(e) =>
                      updateVocalSlice(selectedSlice.id, {
                        gain: parseFloat(e.target.value),
                      })
                    }
                    className="w-20 accent-emerald-400"
                  />
                  <span className="font-mono text-neutral-200 w-9">
                    {Math.round(selectedSlice.gain * 100)}%
                  </span>
                </label>

                {/* スライス削除 */}
                <button
                  type="button"
                  onClick={() => removeVocalSlice(selectedSlice.id)}
                  className="ml-auto px-2 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-300 text-xs"
                >
                  削除
                </button>
              </div>
            ) : (
              <div className="p-2.5 rounded bg-neutral-950 border border-dashed border-neutral-800 text-xs text-neutral-400">
                スロット <strong className="text-fuchsia-300">{activeSliceId}</strong> は未登録です。上の波形をクリックまたは範囲ドラッグしてスライスを登録してください。
              </div>
            )}
          </div>

          {/* 4. 16分音符ステップシーケンサー（4小節＝64ステップ単位ページ切替） */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 space-y-2.5">
            {/* シーケンサーヘッダー */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-fuchsia-300">
                  16分ステップシーケンサー（4小節＝64ステップ）
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-neutral-800 text-neutral-200">
                  配置スライス:{' '}
                  <strong style={{ color: getSliceColor(activeSliceId) }}>
                    {activeSliceId}
                  </strong>
                </span>
                <span className="text-[10px] text-neutral-500">
                  左クリック:配置/選択・右クリック:消去・ホイール:ピッチ上書き・Shift+ホイール:ベロシティ
                </span>
              </div>

              {/* ページ切替＆パターン操作 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={pageIndex <= 0}
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40"
                >
                  ◀ 前4小節
                </button>
                <select
                  value={pageIndex}
                  onChange={(e) => setPageIndex(parseInt(e.target.value, 10))}
                  className="bg-neutral-950 border border-neutral-700 rounded px-2 py-1 text-xs font-mono text-neutral-100"
                >
                  {Array.from({ length: totalPages }, (_, idx) => {
                    const startBar = idx * BARS_PER_PAGE + 1;
                    const endBar = Math.min(
                      project.totalBars,
                      startBar + BARS_PER_PAGE - 1
                    );
                    const countInPage = track.steps.filter(
                      (st) =>
                        st.beat >= idx * BEATS_PER_PAGE - 0.001 &&
                        st.beat < (idx + 1) * BEATS_PER_PAGE - 0.001
                    ).length;
                    return (
                      <option key={idx} value={idx}>
                        Bar {startBar}〜{endBar} (Beat {idx * BEATS_PER_PAGE}〜
                        {endBar * 4}) {countInPage > 0 ? `[${countInPage}]` : ''}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  disabled={pageIndex >= totalPages - 1}
                  onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40"
                >
                  次4小節 ▶
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPageIndex(Math.floor(project.loopStartBeat / BEATS_PER_PAGE))
                  }
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-[11px] text-amber-300"
                >
                  ループ先頭へ
                </button>

                <span className="h-4 w-px bg-neutral-700 mx-0.5" />

                <button
                  type="button"
                  onClick={handleCopyPage}
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-[11px]"
                >
                  4小節コピー
                </button>
                <button
                  type="button"
                  disabled={!copiedPattern}
                  onClick={handlePastePage}
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-[11px]"
                >
                  ペースト
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearVocalChopStepsInRange(pageStartBeat, pageEndBeat);
                    setSelectedStepBeat(null);
                  }}
                  className="px-2 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-300 text-[11px]"
                >
                  ページ消去
                </button>
              </div>
            </div>

            {/* 4小節 × 16ステップ = 64ステップグリッド */}
            <div className="space-y-1.5">
              {/* 拍ガイドヘッダー */}
              <div className="grid grid-cols-[56px_repeat(16,minmax(0,1fr))] gap-1 text-[10px] font-mono text-neutral-500">
                <div className="text-right pr-1">Bar</div>
                {Array.from({ length: STEPS_PER_BAR }, (_, stepIdx) => (
                  <div
                    key={stepIdx}
                    className={`text-center ${
                      stepIdx % 4 === 0 ? 'text-neutral-300 font-bold' : ''
                    }`}
                  >
                    {stepIdx % 4 === 0 ? `Beat ${stepIdx / 4 + 1}` : `.${(stepIdx % 4) + 1}`}
                  </div>
                ))}
              </div>

              {Array.from({ length: BARS_PER_PAGE }, (_, barOffset) => {
                const barNum = pageIndex * BARS_PER_PAGE + barOffset + 1;
                if (barNum > project.totalBars) return null;
                const barStartBeat = (barNum - 1) * 4;

                return (
                  <div
                    key={barNum}
                    className="grid grid-cols-[56px_repeat(16,minmax(0,1fr))] gap-1 items-stretch"
                  >
                    <div className="flex items-center justify-end pr-2 text-[11px] font-mono font-bold text-neutral-400">
                      Bar {barNum}
                    </div>

                    {Array.from({ length: STEPS_PER_BAR }, (_, stepIdx) => {
                      const beat = Math.round((barStartBeat + stepIdx * 0.25) * 4) / 4;
                      const step = stepMap.get(beat);
                      const isSelected = selectedStepBeat === beat;
                      const isCurrentPlayhead = playingStepBeat === beat;
                      const isBeatHead = stepIdx % 4 === 0;
                      const beatGroupAlt = Math.floor(stepIdx / 4) % 2 === 1;
                      const color = step ? getSliceColor(step.sliceId) : undefined;

                      return (
                        <button
                          key={beat}
                          type="button"
                          onClick={() => handleStepCellClick(beat)}
                          onContextMenu={(e) => handleStepCellContextMenu(e, beat)}
                          onWheel={(e) => handleStepCellWheel(e, beat)}
                          style={
                            step && color
                              ? {
                                  backgroundColor: `${color}38`,
                                  borderColor: isSelected ? '#ffffff' : color,
                                }
                              : undefined
                          }
                          className={`relative h-12 rounded border flex flex-col items-center justify-between p-1 transition-all select-none ${
                            step
                              ? 'text-white'
                              : beatGroupAlt
                                ? 'bg-neutral-950/90 border-neutral-800 hover:border-neutral-600'
                                : 'bg-neutral-950/40 border-neutral-800/80 hover:border-neutral-600'
                          } ${isBeatHead && !step ? 'border-l-neutral-700' : ''} ${
                            isCurrentPlayhead
                              ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-neutral-950'
                              : ''
                          }`}
                        >
                          {step ? (
                            <>
                              <span
                                className="text-[11px] font-mono font-extrabold leading-none"
                                style={{ color }}
                              >
                                {step.sliceId}
                              </span>
                              <span className="text-[9px] font-mono leading-none text-neutral-200">
                                {step.semitoneOffset !== 0
                                  ? `${step.semitoneOffset > 0 ? '+' : ''}${step.semitoneOffset}st`
                                  : ''}
                              </span>
                              {/* ベロシティゲージ */}
                              <div className="w-full h-1 bg-black/50 rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${Math.round(step.velocity * 100)}%`,
                                    backgroundColor: color,
                                  }}
                                />
                              </div>
                            </>
                          ) : (
                            <span className="m-auto w-1 h-1 rounded-full bg-neutral-800" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* 選択ステップの詳細編集バー（ピッチ上書き・ベロシティ・スライス変更） */}
            {selectedStep ? (
              <div className="p-2.5 rounded bg-neutral-950 border border-neutral-800 flex flex-wrap items-center gap-3 text-xs">
                <span className="font-mono font-bold text-neutral-200">
                  選択ステップ: Bar {Math.floor(selectedStep.beat / 4) + 1} / Beat{' '}
                  {selectedStep.beat.toFixed(2)}
                </span>

                {/* 割当スライス変更 */}
                <label className="flex items-center gap-1.5">
                  <span className="text-neutral-400">スライス</span>
                  <select
                    value={selectedStep.sliceId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      updateVocalChopStep(selectedStep.beat, { sliceId: nextId });
                      setActiveSliceId(nextId);
                      const s = sliceMap.get(nextId);
                      if (s) {
                        auditionSlice(s, selectedStep.semitoneOffset, selectedStep.velocity);
                      }
                    }}
                    className="bg-neutral-900 border border-neutral-700 rounded px-2 py-0.5 font-mono text-xs"
                  >
                    {track.slices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id}
                      </option>
                    ))}
                  </select>
                </label>

                {/* ピッチ上書き */}
                <div className="flex items-center gap-1.5">
                  <span className="text-neutral-400">上書きPitch</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={selectedStep.semitoneOffset}
                    onChange={(e) =>
                      updateVocalChopStep(selectedStep.beat, {
                        semitoneOffset: parseInt(e.target.value, 10),
                      })
                    }
                    className="w-28 accent-fuchsia-500"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateVocalChopStep(selectedStep.beat, { semitoneOffset: 0 })
                    }
                    className="w-12 text-center font-mono bg-neutral-900 border border-neutral-700 rounded py-0.5 text-fuchsia-300"
                    title="クリックで0半音へリセット"
                  >
                    {selectedStep.semitoneOffset > 0
                      ? `+${selectedStep.semitoneOffset}`
                      : selectedStep.semitoneOffset}
                    st
                  </button>
                </div>

                {/* ベロシティ */}
                <label className="flex items-center gap-1.5">
                  <span className="text-neutral-400">Velocity</span>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={selectedStep.velocity}
                    onChange={(e) =>
                      updateVocalChopStep(selectedStep.beat, {
                        velocity: parseFloat(e.target.value),
                      })
                    }
                    className="w-24 accent-amber-400"
                  />
                  <span className="font-mono text-amber-300 w-9">
                    {Math.round(selectedStep.velocity * 100)}%
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    const s = sliceMap.get(selectedStep.sliceId);
                    if (s) {
                      auditionSlice(s, selectedStep.semitoneOffset, selectedStep.velocity);
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
                >
                  ▶ ステップ試聴
                </button>

                <button
                  type="button"
                  onClick={() => {
                    removeVocalChopStep(selectedStep.beat);
                    setSelectedStepBeat(null);
                  }}
                  className="ml-auto px-2 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-300 text-xs"
                >
                  ステップ削除
                </button>
              </div>
            ) : (
              <div className="p-2 rounded bg-neutral-950/60 border border-neutral-800/80 text-[11px] text-neutral-500">
                ステップセルをクリックするとスライスを配置・選択し、ここで上書きピッチやベロシティを微調整できます。
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};