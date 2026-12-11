import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioBufferCache } from '../audio/AudioBufferCache';
import { audioEngine } from '../audio/AudioEngine';
import { getClipSourceSpeed, getClipStretchDescriptor } from '../audio/TimeStretch';
import type { AudioClip, AutomationPoint, StemTrack } from '../types/project';

export const TIMELINE_HEADER_WIDTH = 248;
const RULER_HEIGHT = 28;
const TRACK_HEIGHT = 116;
const CLIP_TOP_PAD = 8;
const CLIP_BOTTOM_PAD = 8;
const CLIP_HEADER_HEIGHT = 20;
const EDGE_HIT_PX = 8;
const AUTO_POINT_RADIUS = 5;
const AUTO_HIT_RADIUS = 10;
const MIN_CLIP_BEATS = 0.25;
const MIN_FREQ = 20;
const MAX_FREQ = 20000;
const LOG_MIN = Math.log(MIN_FREQ);
const LOG_RANGE = Math.log(MAX_FREQ / MIN_FREQ);

export interface SelectedClipRef {
  trackId: string;
  clipId: string;
}

interface TimelineCanvasProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  cacheVersion: number;
  stretchingKeys: Set<string>;
  selectedClip: SelectedClipRef | null;
  onSelectClip: (selection: SelectedClipRef | null) => void;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onSeek: (beat: number) => void;
  onUploadStem: (trackId: string, e: React.ChangeEvent<HTMLInputElement>) => void;
  onStatusMessage: (msg: string) => void;
}

type DragSession =
  | { kind: 'seek' }
  | {
      kind: 'move-clip';
      trackId: string;
      clipId: string;
      originStartBeat: number;
      pointerStartBeat: number;
      previewClip: AudioClip;
    }
  | {
      kind: 'trim-left';
      trackId: string;
      clipId: string;
      originClip: AudioClip;
      pointerStartBeat: number;
      previewClip: AudioClip;
    }
  | {
      kind: 'trim-right';
      trackId: string;
      clipId: string;
      originClip: AudioClip;
      pointerStartBeat: number;
      previewClip: AudioClip;
    }
  | {
      kind: 'drag-auto';
      trackId: string;
      pointIndex: number;
      previewPoints: AutomationPoint[];
    };

interface HoverInfo {
  cursor: string;
  autoTooltip?: { x: number; y: number; beat: number; frequency: number };
  hoveredAuto?: { trackId: string; pointIndex: number };
}

function freqToY(freq: number, laneTop: number, laneHeight: number): number {
  const pad = 10;
  const usableH = laneHeight - pad * 2;
  const clamped = Math.max(MIN_FREQ, Math.min(MAX_FREQ, freq));
  const norm = (Math.log(clamped) - LOG_MIN) / LOG_RANGE;
  return laneTop + pad + (1 - norm) * usableH;
}

function yToFreq(y: number, laneTop: number, laneHeight: number): number {
  const pad = 10;
  const usableH = laneHeight - pad * 2;
  const norm = Math.max(0, Math.min(1, 1 - (y - (laneTop + pad)) / usableH));
  return Math.exp(LOG_MIN + norm * LOG_RANGE);
}

function formatFreq(freq: number): string {
  if (freq >= 1000) return `${(freq / 1000).toFixed(freq >= 10000 ? 1 : 2)}kHz`;
  return `${Math.round(freq)}Hz`;
}

function snapValue(beat: number, snapStep: number, bypassSnap: boolean): number {
  if (bypassSnap || snapStep <= 0) return Math.max(0, Math.round(beat * 100) / 100);
  return Math.max(0, Math.round(beat / snapStep) * snapStep);
}

function sampleCurveFreq(points: AutomationPoint[], beat: number, defaultFreq: number): number {
  if (points.length === 0) return defaultFreq;
  if (beat <= points[0].beat) return points[0].frequency;
  const last = points[points.length - 1];
  if (beat >= last.beat) return last.frequency;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (beat >= a.beat && beat <= b.beat) {
      const span = b.beat - a.beat;
      if (span <= 1e-5) return b.frequency;
      const ratio = (beat - a.beat) / span;
      return a.frequency * Math.pow(b.frequency / a.frequency, ratio);
    }
  }
  return defaultFreq;
}

export const TimelineCanvas: React.FC<TimelineCanvasProps> = ({
  pixelsPerBeat,
  scrollLeft,
  cacheVersion,
  stretchingKeys,
  selectedClip,
  onSelectClip,
  onScrollLeftChange,
  onZoomChange,
  onSeek,
  onUploadStem,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateStemTrack = useProjectStore((s) => s.updateStemTrack);
  const setFilterAutomation = useProjectStore((s) => s.setFilterAutomation);
  const updateClip = useProjectStore((s) => s.updateClip);
  const removeClip = useProjectStore((s) => s.removeClip);
  const splitClip = useProjectStore((s) => s.splitClip);
  const duplicateClip = useProjectStore((s) => s.duplicateClip);

  const [snapBeats, setSnapBeats] = useState<number>(1);
  const [autoEditMode, setAutoEditMode] = useState<boolean>(false);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [cursorStyle, setCursorStyle] = useState<string>('default');
  const [renderTick, setRenderTick] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const hoverRef = useRef<HoverInfo>({ cursor: 'default' });

  const totalBeats = project.totalBars * 4;
  const totalCanvasHeight = RULER_HEIGHT + project.stemTracks.length * TRACK_HEIGHT;

  const selectedClipObj = useMemo(() => {
    if (!selectedClip) return null;
    const track = project.stemTracks.find((t) => t.id === selectedClip.trackId);
    const clip = track?.clips.find((c) => c.id === selectedClip.clipId);
    return track && clip ? { track, clip } : null;
  }, [project.stemTracks, selectedClip]);

  const selectedClipStretchInfo = useMemo(() => {
    if (!selectedClipObj) return null;
    const desc = getClipStretchDescriptor(selectedClipObj.clip, project.bpm);
    const isBaking = desc.needsStretch && stretchingKeys.has(desc.cacheKey);
    const isBaked = desc.needsStretch && Boolean(audioBufferCache.getStretchedBuffer(desc.cacheKey));
    return { desc, isBaking, isBaked };
  }, [selectedClipObj, project.bpm, stretchingKeys, cacheVersion]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(200, Math.floor(entry.contentRect.width));
        setViewportWidth(nextW);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const getDisplayClip = useCallback((trackId: string, clip: AudioClip): AudioClip => {
    const drag = dragRef.current;
    if (
      drag &&
      (drag.kind === 'move-clip' ||
        drag.kind === 'trim-left' ||
        drag.kind === 'trim-right') &&
      drag.trackId === trackId &&
      drag.clipId === clip.id
    ) {
      return drag.previewClip;
    }
    return clip;
  }, []);

  const getDisplayAutomation = useCallback((track: StemTrack): AutomationPoint[] => {
    const drag = dragRef.current;
    if (drag && drag.kind === 'drag-auto' && drag.trackId === track.id) {
      return drag.previewPoints;
    }
    return track.filterAutomation;
  }, []);

  // --- ベースCanvas描画 ---
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(totalCanvasHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0a0a0c';
    ctx.fillRect(0, 0, viewportWidth, totalCanvasHeight);

    const visibleStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visibleEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    // 1. トラック背景
    for (let tIdx = 0; tIdx < project.stemTracks.length; tIdx++) {
      const laneTop = RULER_HEIGHT + tIdx * TRACK_HEIGHT;
      ctx.fillStyle = tIdx % 2 === 0 ? '#111115' : '#0e0e12';
      ctx.fillRect(0, laneTop, viewportWidth, TRACK_HEIGHT);

      const startBar = Math.floor(visibleStartBeat / 4);
      const endBar = Math.ceil(visibleEndBeat / 4);
      for (let bar = startBar; bar <= endBar; bar++) {
        if (bar % 2 === 1) {
          const bx = beatToX(bar * 4);
          const bw = 4 * pixelsPerBeat;
          ctx.fillStyle = 'rgba(255,255,255,0.018)';
          ctx.fillRect(bx, laneTop, bw, TRACK_HEIGHT);
        }
      }
    }

    // 2. ループ範囲ハイライト
    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.06)';
      ctx.fillRect(lx1, RULER_HEIGHT, lx2 - lx1, totalCanvasHeight - RULER_HEIGHT);
    }

    // 3. 縦グリッド線
    const showSubBeats = pixelsPerBeat >= 44;
    for (let beat = visibleStartBeat; beat <= visibleEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;

      ctx.beginPath();
      ctx.moveTo(x, RULER_HEIGHT);
      ctx.lineTo(x, totalCanvasHeight);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (showSubBeats && beat < totalBeats) {
        ctx.strokeStyle = 'rgba(255,255,255,0.025)';
        for (let sub = 1; sub <= 3; sub++) {
          const sx = Math.round(beatToX(beat + sub * 0.25)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(sx, RULER_HEIGHT);
          ctx.lineTo(sx, totalCanvasHeight);
          ctx.stroke();
        }
      }
    }

    for (let tIdx = 0; tIdx <= project.stemTracks.length; tIdx++) {
      const y = RULER_HEIGHT + tIdx * TRACK_HEIGHT + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(viewportWidth, y);
      ctx.strokeStyle = '#26262e';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 4. Stemクリップ波形描画（ストレッチ済みバッファがあれば自動差し替え）
    const secPerBeat = 60 / project.bpm;

    for (let tIdx = 0; tIdx < project.stemTracks.length; tIdx++) {
      const track = project.stemTracks[tIdx];
      const laneTop = RULER_HEIGHT + tIdx * TRACK_HEIGHT;

      for (const rawClip of track.clips) {
        const clip = getDisplayClip(track.id, rawClip);
        const clipX = beatToX(clip.startBeat);
        const clipW = clip.durationBeats * pixelsPerBeat;
        if (clipX + clipW < 0 || clipX > viewportWidth) continue;

        const clipY = laneTop + CLIP_TOP_PAD;
        const clipH = TRACK_HEIGHT - CLIP_TOP_PAD - CLIP_BOTTOM_PAD;
        const isSelected =
          selectedClip?.trackId === track.id && selectedClip?.clipId === clip.id;

        const stretchDesc = getClipStretchDescriptor(clip, project.bpm);
        const stretchedBuf = stretchDesc.needsStretch
          ? audioBufferCache.getStretchedBuffer(stretchDesc.cacheKey)
          : null;
        const isClipBaking =
          stretchDesc.needsStretch && stretchingKeys.has(stretchDesc.cacheKey);

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(clipX, clipY, Math.max(4, clipW), clipH, 6);
        ctx.clip();

        ctx.fillStyle = track.muted ? 'rgba(64,64,72,0.35)' : `${track.color}24`;
        ctx.fillRect(clipX, clipY, clipW, clipH);

        ctx.fillStyle = track.muted
          ? 'rgba(82,82,91,0.7)'
          : clip.stretchMode === 'preserve-pitch'
            ? '#a855f7cc'
            : `${track.color}cc`;
        ctx.fillRect(clipX, clipY, clipW, CLIP_HEADER_HEIGHT);

        // クリップタイトル＋モードバッジ
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const modeTag =
          clip.stretchMode === 'preserve-pitch'
            ? clip.formantCompensation
              ? ' [PITCH+FMT]'
              : ' [PITCH]'
            : ' [NIGHTCORE]';
        const bpmTag = clip.sourceBpm ? ` ${clip.sourceBpm}BPM` : '';
        const pitchTag =
          clip.pitchSemitones !== 0
            ? ` ${clip.pitchSemitones > 0 ? '+' : ''}${clip.pitchSemitones}st`
            : '';
        ctx.fillText(
          `${clip.name}${modeTag}${bpmTag}${pitchTag}`,
          Math.max(clipX + 6, 4),
          clipY + 14
        );

        const origBuffer = audioBufferCache.getBuffer(clip.fileId);
        const waveTop = clipY + CLIP_HEADER_HEIGHT + 2;
        const waveH = clipH - CLIP_HEADER_HEIGHT - 4;
        const midY = waveTop + waveH / 2;

        if (origBuffer) {
          const useStretchedWave = Boolean(stretchedBuf);
          const activeBuffer = stretchedBuf ?? origBuffer;
          const speed = useStretchedWave
            ? 1.0
            : getClipSourceSpeed(clip, project.bpm);
          const baseOffsetSec = useStretchedWave
            ? clip.offsetSec / stretchDesc.rate
            : clip.offsetSec;

          const audioSecPerPixel = (1 / pixelsPerBeat) * secPerBeat * speed;
          const samplesPerPixel = audioSecPerPixel * activeBuffer.sampleRate;

          const peaks = useStretchedWave
            ? audioBufferCache.getStretchedWaveformPeaks(
                stretchDesc.cacheKey,
                samplesPerPixel
              )
            : audioBufferCache.getWaveformPeaks(clip.fileId, samplesPerPixel);

          if (peaks) {
            const drawStartX = Math.max(0, Math.floor(clipX));
            const drawEndX = Math.min(viewportWidth, Math.ceil(clipX + clipW));
            const halfAmp = (waveH / 2) * 0.92;

            ctx.fillStyle = track.muted
              ? '#71717a'
              : isClipBaking
                ? 'rgba(168, 85, 247, 0.45)'
                : clip.stretchMode === 'preserve-pitch'
                  ? '#c084fc'
                  : track.color;

            for (let px = drawStartX; px < drawEndX; px++) {
              const beatOffset = (px - clipX) / pixelsPerBeat;
              const sec0 = baseOffsetSec + beatOffset * secPerBeat * speed;
              const sec1 = sec0 + audioSecPerPixel;
              if (sec0 >= activeBuffer.duration) break;
              if (sec1 < 0) continue;

              const idx0 = Math.max(
                0,
                Math.floor((sec0 * activeBuffer.sampleRate) / peaks.samplesPerPeak)
              );
              const idx1 = Math.min(
                peaks.length - 1,
                Math.floor((sec1 * activeBuffer.sampleRate) / peaks.samplesPerPeak)
              );

              let lo = 0;
              let hi = 0;
              for (let k = idx0; k <= idx1; k++) {
                if (peaks.min[k] < lo) lo = peaks.min[k];
                if (peaks.max[k] > hi) hi = peaks.max[k];
              }

              const yTop = midY - hi * halfAmp;
              const yBot = midY - lo * halfAmp;
              ctx.fillRect(px, yTop, 1, Math.max(1, yBot - yTop));
            }
          }
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.font = '11px sans-serif';
          ctx.fillText('音声未キャッシュ（WAVを再読込してください）', clipX + 8, midY + 4);
        }

        // ベイク処理中オーバーレイ表示
        if (isClipBaking) {
          ctx.fillStyle = 'rgba(15, 10, 28, 0.72)';
          ctx.fillRect(clipX, waveTop, clipW, waveH);
          ctx.fillStyle = '#e9d5ff';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('タイムストレッチ処理中...', Math.max(clipX + 10, 8), midY + 4);
        }

        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(clipX, midY, clipW, 1);

        ctx.restore();

        // クリップ枠線
        ctx.beginPath();
        ctx.roundRect(clipX + 0.5, clipY + 0.5, Math.max(4, clipW) - 1, clipH - 1, 6);
        ctx.strokeStyle = isSelected
          ? '#ffffff'
          : clip.stretchMode === 'preserve-pitch'
            ? '#a855f7cc'
            : `${track.color}aa`;
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.stroke();

        if (isSelected && clipW >= 18) {
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.fillRect(clipX + 2, clipY + clipH / 2 - 10, 3, 20);
          ctx.fillRect(clipX + clipW - 5, clipY + clipH / 2 - 10, 3, 20);
        }
      }

      // 5. フィルターオートメーション描画
      if (track.filterEnabled) {
        const points = [...getDisplayAutomation(track)].sort((a, b) => a.beat - b.beat);
        const defaultFreq = track.filterType === 'highpass' ? MIN_FREQ : MAX_FREQ;
        const curveColor = track.filterType === 'highpass' ? '#fbbf24' : '#34d399';
        const shadeColor =
          track.filterType === 'highpass'
            ? 'rgba(251, 191, 36, 0.10)'
            : 'rgba(52, 211, 153, 0.10)';

        const guideFreqs = [20000, 2000, 200, 20];
        ctx.font = '9px ui-monospace, monospace';
        for (const gf of guideFreqs) {
          const gy = Math.round(freqToY(gf, laneTop, TRACK_HEIGHT)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(viewportWidth, gy);
          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.setLineDash([3, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(255,255,255,0.38)';
          ctx.fillText(formatFreq(gf), viewportWidth - 36, gy - 2);
        }

        const polyCoords: Array<{ x: number; y: number }> = [];
        if (points.length === 0) {
          const yDef = freqToY(defaultFreq, laneTop, TRACK_HEIGHT);
          polyCoords.push({ x: 0, y: yDef }, { x: viewportWidth, y: yDef });
        } else {
          const firstX = beatToX(points[0].beat);
          const firstY = freqToY(points[0].frequency, laneTop, TRACK_HEIGHT);
          if (firstX > 0) polyCoords.push({ x: 0, y: firstY });
          for (const pt of points) {
            polyCoords.push({
              x: beatToX(pt.beat),
              y: freqToY(pt.frequency, laneTop, TRACK_HEIGHT),
            });
          }
          const last = points[points.length - 1];
          const lastX = beatToX(last.beat);
          const lastY = freqToY(last.frequency, laneTop, TRACK_HEIGHT);
          if (lastX < viewportWidth) polyCoords.push({ x: viewportWidth, y: lastY });
        }

        if (polyCoords.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(polyCoords[0].x, polyCoords[0].y);
          for (let i = 1; i < polyCoords.length; i++) {
            ctx.lineTo(polyCoords[i].x, polyCoords[i].y);
          }
          const fillEdgeY =
            track.filterType === 'highpass' ? laneTop + TRACK_HEIGHT : laneTop;
          ctx.lineTo(polyCoords[polyCoords.length - 1].x, fillEdgeY);
          ctx.lineTo(polyCoords[0].x, fillEdgeY);
          ctx.closePath();
          ctx.fillStyle = shadeColor;
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(polyCoords[0].x, polyCoords[0].y);
          for (let i = 1; i < polyCoords.length; i++) {
            ctx.lineTo(polyCoords[i].x, polyCoords[i].y);
          }
          ctx.strokeStyle = curveColor;
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        points.forEach((pt, idx) => {
          const px = beatToX(pt.beat);
          if (px < -12 || px > viewportWidth + 12) return;
          const py = freqToY(pt.frequency, laneTop, TRACK_HEIGHT);
          const isHovered =
            hoverRef.current.hoveredAuto?.trackId === track.id &&
            hoverRef.current.hoveredAuto?.pointIndex === idx;

          ctx.beginPath();
          ctx.arc(
            px,
            py,
            isHovered ? AUTO_POINT_RADIUS + 2 : AUTO_POINT_RADIUS,
            0,
            Math.PI * 2
          );
          ctx.fillStyle = isHovered ? '#ffffff' : curveColor;
          ctx.fill();
          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        });
      }
    }

    // 6. 上部ルーラー
    ctx.fillStyle = '#141419';
    ctx.fillRect(0, 0, viewportWidth, RULER_HEIGHT);

    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.35)';
      ctx.fillRect(lx1, 0, lx2 - lx1, RULER_HEIGHT);
      ctx.fillStyle = '#ec4899';
      ctx.fillRect(lx1, 0, lx2 - lx1, 3);
    }

    for (let beat = visibleStartBeat; beat <= visibleEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 4 : 18);
      ctx.lineTo(x, RULER_HEIGHT);
      ctx.strokeStyle = isBar ? '#71717a' : '#3f3f46';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (isBar) {
        const barNum = Math.floor(beat / 4) + 1;
        ctx.fillStyle = '#d4d4d8';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(`${barNum}`, x + 4, 15);
      }
    }

    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(viewportWidth, RULER_HEIGHT - 0.5);
    ctx.strokeStyle = '#2e2e38';
    ctx.stroke();

    // 7. 周波数ツールチップ
    const tip = hoverRef.current.autoTooltip;
    if (tip) {
      const label = `B${tip.beat.toFixed(2)} | ${formatFreq(tip.frequency)}`;
      ctx.font = 'bold 11px ui-monospace, monospace';
      const w = ctx.measureText(label).width + 12;
      const tx = Math.min(viewportWidth - w - 4, Math.max(4, tip.x + 10));
      const ty = Math.max(RULER_HEIGHT + 4, tip.y - 24);
      ctx.fillStyle = 'rgba(9, 9, 11, 0.92)';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tx, ty, w, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(label, tx + 6, ty + 14);
    }
  }, [
    project,
    viewportWidth,
    totalCanvasHeight,
    scrollLeft,
    pixelsPerBeat,
    selectedClip,
    cacheVersion,
    stretchingKeys,
    renderTick,
    totalBeats,
    getDisplayClip,
    getDisplayAutomation,
  ]);

  // --- オーバーレイCanvas：60fps赤線再生ヘッド ---
  useEffect(() => {
    const canvas = playheadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(totalCanvasHeight * dpr);

    let rafId = 0;
    const drawPlayhead = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, totalCanvasHeight);

      const beat = audioEngine.getCurrentBeat();
      const x = beat * pixelsPerBeat - scrollLeft;

      if (x >= -8 && x <= viewportWidth + 8) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, totalCanvasHeight);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x - 6, 0);
        ctx.lineTo(x + 6, 0);
        ctx.lineTo(x, 10);
        ctx.closePath();
        ctx.fillStyle = '#ef4444';
        ctx.fill();
      }
      rafId = requestAnimationFrame(drawPlayhead);
    };

    rafId = requestAnimationFrame(drawPlayhead);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, totalCanvasHeight, pixelsPerBeat, scrollLeft]);

  const getCanvasCoords = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = baseCanvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));
    const trackIndex =
      y >= RULER_HEIGHT ? Math.floor((y - RULER_HEIGHT) / TRACK_HEIGHT) : -1;
    return { x, y, beat, trackIndex };
  };

  const hitTest = (x: number, y: number, trackIndex: number) => {
    if (trackIndex < 0 || trackIndex >= project.stemTracks.length) {
      return { type: 'none' as const };
    }
    const track = project.stemTracks[trackIndex];
    const laneTop = RULER_HEIGHT + trackIndex * TRACK_HEIGHT;
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    if (track.filterEnabled) {
      const points = getDisplayAutomation(track);
      for (let i = 0; i < points.length; i++) {
        const px = beatToX(points[i].beat);
        const py = freqToY(points[i].frequency, laneTop, TRACK_HEIGHT);
        if (Math.hypot(x - px, y - py) <= AUTO_HIT_RADIUS) {
          return { type: 'auto-point' as const, track, pointIndex: i, laneTop };
        }
      }
    }

    if (track.filterEnabled && autoEditMode) {
      return { type: 'auto-add' as const, track, laneTop };
    }

    const clipY = laneTop + CLIP_TOP_PAD;
    const clipH = TRACK_HEIGHT - CLIP_TOP_PAD - CLIP_BOTTOM_PAD;
    if (y >= clipY && y <= clipY + clipH) {
      for (let i = track.clips.length - 1; i >= 0; i--) {
        const clip = track.clips[i];
        const cx1 = beatToX(clip.startBeat);
        const cx2 = cx1 + clip.durationBeats * pixelsPerBeat;
        if (x >= cx1 - 2 && x <= cx2 + 2) {
          if (track.filterEnabled && y > clipY + CLIP_HEADER_HEIGHT) {
            const points = [...track.filterAutomation].sort((a, b) => a.beat - b.beat);
            const defaultFreq = track.filterType === 'highpass' ? MIN_FREQ : MAX_FREQ;
            const beatAtX = (x + scrollLeft) / pixelsPerBeat;
            const curveY = freqToY(
              sampleCurveFreq(points, beatAtX, defaultFreq),
              laneTop,
              TRACK_HEIGHT
            );
            if (Math.abs(y - curveY) <= 10) {
              return { type: 'auto-add' as const, track, laneTop };
            }
          }

          if (x <= cx1 + EDGE_HIT_PX && cx2 - cx1 >= 16) {
            return { type: 'clip-left' as const, track, clip };
          }
          if (x >= cx2 - EDGE_HIT_PX && cx2 - cx1 >= 16) {
            return { type: 'clip-right' as const, track, clip };
          }
          return { type: 'clip-body' as const, track, clip };
        }
      }
    }

    if (track.filterEnabled) {
      return { type: 'auto-add' as const, track, laneTop };
    }

    return { type: 'empty' as const };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    const { x, y, beat, trackIndex } = getCanvasCoords(e);

    if (y < RULER_HEIGHT) {
      const targetBeat = snapValue(beat, snapBeats, e.altKey);
      onSeek(targetBeat);
      dragRef.current = { kind: 'seek' };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const hit = hitTest(x, y, trackIndex);

    if (hit.type === 'auto-point') {
      const points = [...hit.track.filterAutomation].sort((a, b) => a.beat - b.beat);
      dragRef.current = {
        kind: 'drag-auto',
        trackId: hit.track.id,
        pointIndex: hit.pointIndex,
        previewPoints: points,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setRenderTick((t) => t + 1);
      return;
    }

    if (hit.type === 'auto-add') {
      const snappedBeat = snapValue(beat, snapBeats, e.altKey);
      const freq = yToFreq(y, hit.laneTop, TRACK_HEIGHT);
      const nextPoints = [
        ...hit.track.filterAutomation,
        { beat: snappedBeat, frequency: freq },
      ].sort((a, b) => a.beat - b.beat);

      const insertedIdx = nextPoints.findIndex(
        (p) => Math.abs(p.beat - snappedBeat) < 1e-4 && Math.abs(p.frequency - freq) < 1e-3
      );

      dragRef.current = {
        kind: 'drag-auto',
        trackId: hit.track.id,
        pointIndex: insertedIdx >= 0 ? insertedIdx : nextPoints.length - 1,
        previewPoints: nextPoints,
      };
      hoverRef.current = {
        cursor: 'grabbing',
        hoveredAuto: {
          trackId: hit.track.id,
          pointIndex: dragRef.current.pointIndex,
        },
        autoTooltip: { x, y, beat: snappedBeat, frequency: freq },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setRenderTick((t) => t + 1);
      return;
    }

    if (hit.type === 'clip-body') {
      onSelectClip({ trackId: hit.track.id, clipId: hit.clip.id });
      dragRef.current = {
        kind: 'move-clip',
        trackId: hit.track.id,
        clipId: hit.clip.id,
        originStartBeat: hit.clip.startBeat,
        pointerStartBeat: beat,
        previewClip: { ...hit.clip },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setCursorStyle('grabbing');
      return;
    }

    if (hit.type === 'clip-left') {
      onSelectClip({ trackId: hit.track.id, clipId: hit.clip.id });
      dragRef.current = {
        kind: 'trim-left',
        trackId: hit.track.id,
        clipId: hit.clip.id,
        originClip: { ...hit.clip },
        pointerStartBeat: beat,
        previewClip: { ...hit.clip },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setCursorStyle('ew-resize');
      return;
    }

    if (hit.type === 'clip-right') {
      onSelectClip({ trackId: hit.track.id, clipId: hit.clip.id });
      dragRef.current = {
        kind: 'trim-right',
        trackId: hit.track.id,
        clipId: hit.clip.id,
        originClip: { ...hit.clip },
        pointerStartBeat: beat,
        previewClip: { ...hit.clip },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setCursorStyle('ew-resize');
      return;
    }

    onSelectClip(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, beat, trackIndex } = getCanvasCoords(e);
    const drag = dragRef.current;

    if (!drag) {
      if (y < RULER_HEIGHT) {
        setCursorStyle('pointer');
        if (hoverRef.current.hoveredAuto || hoverRef.current.autoTooltip) {
          hoverRef.current = { cursor: 'pointer' };
          setRenderTick((t) => t + 1);
        }
        return;
      }

      const hit = hitTest(x, y, trackIndex);
      let nextCursor = 'default';
      let nextHoveredAuto: HoverInfo['hoveredAuto'] = undefined;
      let nextTooltip: HoverInfo['autoTooltip'] = undefined;

      if (hit.type === 'auto-point') {
        nextCursor = 'grab';
        nextHoveredAuto = { trackId: hit.track.id, pointIndex: hit.pointIndex };
        const pt = hit.track.filterAutomation[hit.pointIndex];
        if (pt) nextTooltip = { x, y, beat: pt.beat, frequency: pt.frequency };
      } else if (hit.type === 'auto-add') {
        nextCursor = 'crosshair';
      } else if (hit.type === 'clip-left' || hit.type === 'clip-right') {
        nextCursor = 'ew-resize';
      } else if (hit.type === 'clip-body') {
        nextCursor = 'grab';
      }

      setCursorStyle(nextCursor);
      const prev = hoverRef.current;
      const changed =
        prev.hoveredAuto?.trackId !== nextHoveredAuto?.trackId ||
        prev.hoveredAuto?.pointIndex !== nextHoveredAuto?.pointIndex ||
        Boolean(prev.autoTooltip) !== Boolean(nextTooltip);

      hoverRef.current = {
        cursor: nextCursor,
        hoveredAuto: nextHoveredAuto,
        autoTooltip: nextTooltip,
      };
      if (changed || nextTooltip) setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'seek') {
      onSeek(snapValue(beat, snapBeats, e.altKey));
      return;
    }

    if (drag.kind === 'move-clip') {
      const delta = beat - drag.pointerStartBeat;
      const rawStart = Math.max(0, drag.originStartBeat + delta);
      const snappedStart = Math.min(
        totalBeats - drag.previewClip.durationBeats,
        snapValue(rawStart, snapBeats, e.altKey)
      );
      drag.previewClip = {
        ...drag.previewClip,
        startBeat: Math.max(0, snappedStart),
      };
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'trim-left') {
      const orig = drag.originClip;
      const secPerBeat = 60 / project.bpm;
      const sourceSpeed = getClipSourceSpeed(orig, project.bpm);

      const rawStart = orig.startBeat + (beat - drag.pointerStartBeat);
      const snappedStart = snapValue(rawStart, snapBeats, e.altKey);
      let delta = snappedStart - orig.startBeat;

      const minDeltaByOffset = -orig.offsetSec / (secPerBeat * sourceSpeed);
      const minDeltaByTimeline = -orig.startBeat;
      const minDelta = Math.max(minDeltaByOffset, minDeltaByTimeline);
      const maxDelta = orig.durationBeats - MIN_CLIP_BEATS;
      delta = Math.max(minDelta, Math.min(maxDelta, delta));

      drag.previewClip = {
        ...orig,
        startBeat: orig.startBeat + delta,
        durationBeats: orig.durationBeats - delta,
        offsetSec: Math.max(0, orig.offsetSec + delta * secPerBeat * sourceSpeed),
      };
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'trim-right') {
      const orig = drag.originClip;
      const buffer = audioBufferCache.getBuffer(orig.fileId);
      const secPerBeat = 60 / project.bpm;
      const sourceSpeed = getClipSourceSpeed(orig, project.bpm);

      const maxDurByBuffer = buffer
        ? Math.max(
            MIN_CLIP_BEATS,
            (buffer.duration - orig.offsetSec) / sourceSpeed / secPerBeat
          )
        : totalBeats;
      const maxDur = Math.min(maxDurByBuffer, totalBeats - orig.startBeat);

      const rawEnd = orig.startBeat + orig.durationBeats + (beat - drag.pointerStartBeat);
      const snappedEnd = snapValue(rawEnd, snapBeats, e.altKey);
      const nextDur = Math.max(MIN_CLIP_BEATS, Math.min(maxDur, snappedEnd - orig.startBeat));

      drag.previewClip = {
        ...orig,
        durationBeats: nextDur,
      };
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'drag-auto') {
      const tIdx = project.stemTracks.findIndex((t) => t.id === drag.trackId);
      if (tIdx < 0) return;
      const laneTop = RULER_HEIGHT + tIdx * TRACK_HEIGHT;
      const snappedBeat = Math.max(
        0,
        Math.min(totalBeats, snapValue(beat, snapBeats, e.altKey))
      );
      const nextFreq = yToFreq(y, laneTop, TRACK_HEIGHT);

      drag.previewPoints = drag.previewPoints.map((p, idx) =>
        idx === drag.pointIndex ? { beat: snappedBeat, frequency: nextFreq } : p
      );
      hoverRef.current = {
        cursor: 'grabbing',
        hoveredAuto: { trackId: drag.trackId, pointIndex: drag.pointIndex },
        autoTooltip: { x, y, beat: snappedBeat, frequency: nextFreq },
      };
      setRenderTick((t) => t + 1);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setCursorStyle('default');

    if (drag.kind === 'move-clip' || drag.kind === 'trim-left' || drag.kind === 'trim-right') {
      updateClip(drag.trackId, drag.clipId, {
        startBeat: drag.previewClip.startBeat,
        offsetSec: drag.previewClip.offsetSec,
        durationBeats: drag.previewClip.durationBeats,
      });
    } else if (drag.kind === 'drag-auto') {
      setFilterAutomation(drag.trackId, drag.previewPoints);
      hoverRef.current = { cursor: 'default' };
    }
    setRenderTick((t) => t + 1);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y, trackIndex } = getCanvasCoords(e);
    const hit = hitTest(x, y, trackIndex);
    if (hit.type === 'auto-point') {
      const sorted = [...hit.track.filterAutomation].sort((a, b) => a.beat - b.beat);
      const next = sorted.filter((_, idx) => idx !== hit.pointIndex);
      setFilterAutomation(hit.track.id, next);
      hoverRef.current = { cursor: 'default' };
      setRenderTick((t) => t + 1);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = viewportRef.current?.getBoundingClientRect();
      const anchorX = rect ? e.clientX - rect.left : viewportWidth / 2;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      onZoomChange(pixelsPerBeat * factor, anchorX);
      return;
    }

    const delta =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (delta !== 0) {
      e.preventDefault();
      onScrollLeftChange(scrollLeft + delta);
    }
  };

  const handleSplitSelected = useCallback(() => {
    if (!selectedClipObj) return;
    const currentBeat = audioEngine.getCurrentBeat();
    const newId = splitClip(selectedClipObj.track.id, selectedClipObj.clip.id, currentBeat);
    if (newId) {
      onSelectClip({ trackId: selectedClipObj.track.id, clipId: newId });
      onStatusMessage(`クリップを拍 ${currentBeat.toFixed(2)} で分割しました。`);
    } else {
      onStatusMessage('再生ヘッドを選択クリップの内側に置いてから分割してください。');
    }
  }, [selectedClipObj, splitClip, onSelectClip, onStatusMessage]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedClipObj) return;
    const newId = duplicateClip(selectedClipObj.track.id, selectedClipObj.clip.id);
    if (newId) {
      onSelectClip({ trackId: selectedClipObj.track.id, clipId: newId });
      onStatusMessage('クリップを複製しました。');
    }
  }, [selectedClipObj, duplicateClip, onSelectClip, onStatusMessage]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedClipObj) return;
    removeClip(selectedClipObj.track.id, selectedClipObj.clip.id);
    onSelectClip(null);
    onStatusMessage('クリップを削除しました。');
  }, [selectedClipObj, removeClip, onSelectClip, onStatusMessage]);

  // クリップ編集キーボードショートカット（S / Ctrl+D / Delete / Backspace）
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
      if (!selectedClipObj) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
      } else if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleSplitSelected();
      } else if ((e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleDuplicateSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedClipObj, handleDeleteSelected, handleSplitSelected, handleDuplicateSelected]);

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* タイムライン上部ツールバー */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <span className="text-[10px] text-neutral-400 px-1.5">Snap</span>
            <button
              onClick={() => setSnapBeats(1)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                snapBeats === 1
                  ? 'bg-pink-600 text-white font-bold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              1拍
            </button>
            <button
              onClick={() => setSnapBeats(0.25)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                snapBeats === 0.25
                  ? 'bg-pink-600 text-white font-bold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              1/4拍
            </button>
          </div>
          <span className="text-[10px] text-neutral-500 hidden sm:inline">
            Alt押下でスナップ解除
          </span>

          <button
            onClick={() => setAutoEditMode((v) => !v)}
            className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
              autoEditMode
                ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:text-neutral-200'
            }`}
            title="ONにするとフィルター有効トラック上でクリップ上からも直接オートメーション点を追加できます"
          >
            Auto編集 {autoEditMode ? 'ON' : 'OFF'}
          </button>

          <div className="w-px h-4 bg-neutral-800" />

          <button
            onClick={handleSplitSelected}
            disabled={!selectedClipObj}
            className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 border border-neutral-700"
            title="再生ヘッド位置で選択クリップを分割 (S)"
          >
            分割 (S)
          </button>
          <button
            onClick={handleDuplicateSelected}
            disabled={!selectedClipObj}
            className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 border border-neutral-700"
            title="選択クリップを複製 (Ctrl+D)"
          >
            複製
          </button>
          <button
            onClick={handleDeleteSelected}
            disabled={!selectedClipObj}
            className="px-2 py-1 rounded bg-neutral-800 hover:bg-red-900/70 disabled:opacity-40 text-red-300 border border-neutral-700"
            title="選択クリップを削除 (Delete / Backspace)"
          >
            削除
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-neutral-400">Zoom</span>
          <input
            type="range"
            min={16}
            max={160}
            step={2}
            value={Math.round(pixelsPerBeat)}
            onChange={(e) => onZoomChange(Number(e.target.value))}
            className="w-28 accent-pink-500"
          />
          <span className="font-mono text-[11px] text-neutral-400 w-12 text-right">
            {Math.round(pixelsPerBeat)}px
          </span>
        </div>
      </div>

      {/* 選択中クリップのインスペクター（ストレッチモード・フォルマント補正・BPM・ピッチ等） */}
      {selectedClipObj && (
        <div className="px-3 py-2 bg-neutral-950/90 border-b border-neutral-800 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-mono font-bold text-pink-300 truncate max-w-[180px]">
            選択中: {selectedClipObj.clip.name}
          </span>

          {/* Stretch Mode 切替（Nightcore vs 音程維持） */}
          <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-700 rounded p-0.5">
            <button
              type="button"
              onClick={() =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  stretchMode: 'repitch',
                })
              }
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                selectedClipObj.clip.stretchMode === 'repitch'
                  ? 'bg-pink-600 text-white'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="速度に比例してピッチも上がるNightcoreモード（低負荷・即時反映）"
            >
              Repitch (Nightcore)
            </button>
            <button
              type="button"
              onClick={() =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  stretchMode: 'preserve-pitch',
                  formantCompensation:
                    selectedClipObj.clip.formantCompensation ??
                    selectedClipObj.track.id === 'stem-vocal',
                })
              }
              className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                selectedClipObj.clip.stretchMode === 'preserve-pitch'
                  ? 'bg-violet-600 text-white'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Signalsmith Stretch WASMで音程を維持したままBPM同期"
            >
              音程維持 (WASM)
            </button>
          </div>

          {/* ボーカル向けフォルマント補正 ON/OFF */}
          {selectedClipObj.clip.stretchMode === 'preserve-pitch' && (
            <label
              className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-violet-800/70 bg-violet-950/40 cursor-pointer select-none"
              title="ピッチ変更時の声質（声道共鳴）の違和感を軽減します（ボーカル推奨）"
            >
              <input
                type="checkbox"
                checked={Boolean(selectedClipObj.clip.formantCompensation)}
                onChange={(e) =>
                  updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                    formantCompensation: e.target.checked,
                  })
                }
                className="accent-violet-500"
              />
              <span className="text-[11px] text-violet-200 font-semibold">
                フォルマント補正
              </span>
            </label>
          )}

          {/* ベイク状態バッジ */}
          {selectedClipStretchInfo?.isBaking && (
            <span className="text-[11px] font-semibold text-violet-300 animate-pulse">
              タイムストレッチ処理中...
            </span>
          )}
          {selectedClipStretchInfo?.isBaked && !selectedClipStretchInfo.isBaking && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800 text-emerald-300">
              ベイク済 ({selectedClipStretchInfo.desc.rate.toFixed(2)}x)
            </span>
          )}

          <label className="flex items-center gap-1">
            <span className="text-neutral-400">原曲BPM</span>
            <input
              type="number"
              min={60}
              max={260}
              step={0.5}
              value={selectedClipObj.clip.sourceBpm ?? ''}
              placeholder="無し"
              onChange={(e) =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  sourceBpm: e.target.value ? Number(e.target.value) : null,
                })
              }
              className="w-16 px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
            />
          </label>

          <label className="flex items-center gap-1">
            <span className="text-neutral-400">頭出し(秒)</span>
            <input
              type="number"
              min={0}
              step={0.01}
              value={Number(selectedClipObj.clip.offsetSec.toFixed(3))}
              onChange={(e) =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  offsetSec: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-16 px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
            />
          </label>

          <label className="flex items-center gap-1">
            <span className="text-neutral-400">Pitch</span>
            <input
              type="number"
              min={-12}
              max={12}
              step={1}
              value={selectedClipObj.clip.pitchSemitones}
              onChange={(e) =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  pitchSemitones: Math.max(-12, Math.min(12, Number(e.target.value) || 0)),
                })
              }
              className="w-12 px-1 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
            />
          </label>

          <label className="flex items-center gap-1">
            <span className="text-neutral-400">Gain</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={selectedClipObj.clip.gain}
              onChange={(e) =>
                updateClip(selectedClipObj.track.id, selectedClipObj.clip.id, {
                  gain: Number(e.target.value),
                })
              }
              className="w-16 accent-sky-400"
            />
            <span className="font-mono text-[11px] text-neutral-300 w-9">
              {Math.round(selectedClipObj.clip.gain * 100)}%
            </span>
          </label>

          <span className="ml-auto font-mono text-[11px] text-neutral-500">
            Start: {selectedClipObj.clip.startBeat.toFixed(2)} / Len:{' '}
            {selectedClipObj.clip.durationBeats.toFixed(2)}拍
          </span>
        </div>
      )}

      {/* メイン領域 */}
      <div className="flex select-none">
        <div
          style={{ width: TIMELINE_HEADER_WIDTH }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800"
        >
          <div
            style={{ height: RULER_HEIGHT }}
            className="px-2.5 flex items-center justify-between border-b border-neutral-800 bg-neutral-950/60 text-[10px] font-mono text-neutral-500"
          >
            <span>STEM TRACKS</span>
            <span>Ctrl+Wheel: Zoom</span>
          </div>

          {project.stemTracks.map((track) => (
            <div
              key={track.id}
              style={{ height: TRACK_HEIGHT }}
              className="px-2.5 py-2 border-b border-neutral-800 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: track.color }}
                  />
                  <span className="text-xs font-bold truncate">{track.name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <label className="px-1.5 py-0.5 text-[10px] bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded cursor-pointer">
                    +WAV
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={(e) => onUploadStem(track.id, e)}
                      className="hidden"
                    />
                  </label>
                  <button
                    onClick={() => updateStemTrack(track.id, { muted: !track.muted })}
                    className={`w-5 h-5 text-[10px] rounded font-bold ${
                      track.muted ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    M
                  </button>
                  <button
                    onClick={() => updateStemTrack(track.id, { solo: !track.solo })}
                    className={`w-5 h-5 text-[10px] rounded font-bold ${
                      track.solo ? 'bg-yellow-500 text-black' : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    S
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[10px] text-neutral-400">
                <label className="flex items-center gap-1">
                  <span className="w-5">Vol</span>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={track.volume}
                    onChange={(e) =>
                      updateStemTrack(track.id, { volume: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
                <label className="flex items-center gap-1">
                  <span className="w-7">Duck</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={track.duckingAmount}
                    onChange={(e) =>
                      updateStemTrack(track.id, {
                        duckingAmount: Number(e.target.value),
                      })
                    }
                    className="w-full accent-pink-500"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-1 text-[10px]">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      const nextEnabled = !track.filterEnabled;
                      updateStemTrack(track.id, { filterEnabled: nextEnabled });
                      if (nextEnabled) setAutoEditMode(true);
                    }}
                    className={`px-1.5 py-0.5 rounded font-semibold border ${
                      track.filterEnabled
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                        : 'bg-neutral-950 border-neutral-800 text-neutral-500'
                    }`}
                  >
                    Filter {track.filterEnabled ? 'ON' : 'OFF'}
                  </button>

                  {track.filterEnabled && (
                    <button
                      onClick={() =>
                        updateStemTrack(track.id, {
                          filterType:
                            track.filterType === 'highpass' ? 'lowpass' : 'highpass',
                        })
                      }
                      className={`px-1.5 py-0.5 rounded font-mono font-bold border ${
                        track.filterType === 'highpass'
                          ? 'bg-amber-950/60 border-amber-700 text-amber-300'
                          : 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                      }`}
                    >
                      {track.filterType === 'highpass' ? 'HPF' : 'LPF'}
                    </button>
                  )}
                </div>

                {track.filterEnabled && track.filterAutomation.length > 0 && (
                  <button
                    onClick={() => setFilterAutomation(track.id, [])}
                    className="text-neutral-500 hover:text-red-400 underline"
                    title="オートメーション点をすべて削除"
                  >
                    Clear ({track.filterAutomation.length})
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div
          ref={viewportRef}
          onWheel={handleWheel}
          className="relative flex-1 overflow-hidden bg-neutral-950"
          style={{ height: totalCanvasHeight }}
        >
          <canvas
            ref={baseCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onContextMenu={handleContextMenu}
            style={{
              width: viewportWidth,
              height: totalCanvasHeight,
              cursor: cursorStyle,
              touchAction: 'none',
            }}
            className="block"
          />
          <canvas
            ref={playheadCanvasRef}
            style={{ width: viewportWidth, height: totalCanvasHeight }}
            className="pointer-events-none absolute inset-0 block"
          />
        </div>
      </div>
    </section>
  );
};