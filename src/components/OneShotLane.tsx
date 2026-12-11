import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveOneShotTrack, useProjectStore } from '../store/useProjectStore';
import { audioBufferCache } from '../audio/AudioBufferCache';
import { audioEngine } from '../audio/AudioEngine';
import { previewOneShotBuffer } from '../audio/OneShotEngine';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { OneShotEvent, OneShotSample } from '../types/project';

const ROW_HEIGHT = 32;
const LEFT_TRACK_CTRL_WIDTH = 94;
const SAMPLE_LIST_WIDTH = TIMELINE_HEADER_WIDTH - LEFT_TRACK_CTRL_WIDTH; // 154px
const MAX_VISIBLE_ROWS = 7;

interface OneShotLaneProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  cacheVersion: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onUploadOneShots: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onStatusMessage: (msg: string) => void;
}

interface DragState {
  eventId: string;
  originBeat: number;
  pointerStartBeat: number;
  previewBeat: number;
  moved: boolean;
}

function snapBeat(beat: number, step: number, bypass: boolean): number {
  if (bypass || step <= 0) return Math.max(0, Math.round(beat * 100) / 100);
  return Math.max(0, Math.round(beat / step) * step);
}

export const OneShotLane: React.FC<OneShotLaneProps> = ({
  pixelsPerBeat,
  scrollLeft,
  cacheVersion,
  onScrollLeftChange,
  onZoomChange,
  onUploadOneShots,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateOneShotTrack = useProjectStore((s) => s.updateOneShotTrack);
  const updateOneShotSample = useProjectStore((s) => s.updateOneShotSample);
  const removeOneShotSample = useProjectStore((s) => s.removeOneShotSample);
  const addOneShotEvent = useProjectStore((s) => s.addOneShotEvent);
  const updateOneShotEvent = useProjectStore((s) => s.updateOneShotEvent);
  const removeOneShotEvent = useProjectStore((s) => s.removeOneShotEvent);
  const duplicateOneShotEvent = useProjectStore((s) => s.duplicateOneShotEvent);

  const track = useMemo(
    () => resolveOneShotTrack(project.oneShotTrack),
    [project.oneShotTrack]
  );

  const [gridStep, setGridStep] = useState<0.25 | 0.5 | 1>(0.25);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');
  const [renderTick, setRenderTick] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const totalBeats = project.totalBars * 4;
  const rowCount = track.samples.length;
  const canvasHeight = Math.max(72, rowCount * ROW_HEIGHT);
  const maxScrollContainerHeight = MAX_VISIBLE_ROWS * ROW_HEIGHT;

  const sampleIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    track.samples.forEach((s, idx) => map.set(s.id, idx));
    return map;
  }, [track.samples]);

  const sampleById = useMemo(
    () => new Map(track.samples.map((s) => [s.id, s])),
    [track.samples]
  );

  const selectedEvent = useMemo(
    () => track.events.find((e) => e.id === selectedEventId) ?? null,
    [track.events, selectedEventId]
  );

  const selectedSample = selectedEvent
    ? sampleById.get(selectedEvent.sampleId) ?? null
    : null;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(200, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const triggerPreview = useCallback(
    (
      sample: OneShotSample,
      opts?: { volume?: number; semitoneOffset?: number; reverse?: boolean }
    ) => {
      const buf = audioBufferCache.getBuffer(sample.fileId);
      if (!buf) {
        onStatusMessage(`音声バッファが見つかりません: ${sample.name}`);
        return;
      }
      const ctx = audioEngine.getContext();
      previewOneShotBuffer(ctx, buf, {
        volume: (opts?.volume ?? 1.0) * sample.gain * track.volume,
        semitoneOffset: opts?.semitoneOffset ?? 0,
        reverse: opts?.reverse ?? false,
      });
    },
    [track.volume, onStatusMessage]
  );

  const handleDeleteSelected = useCallback(() => {
    if (!selectedEvent) return;
    removeOneShotEvent(selectedEvent.id);
    setSelectedEventId(null);
    onStatusMessage('単音イベントを削除しました。');
  }, [selectedEvent, removeOneShotEvent, onStatusMessage]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedEvent) return;
    const newId = duplicateOneShotEvent(selectedEvent.id, Math.max(gridStep, 1));
    if (newId) {
      setSelectedEventId(newId);
      onStatusMessage('単音イベントを複製しました。');
    }
  }, [selectedEvent, duplicateOneShotEvent, gridStep, onStatusMessage]);

  // 選択イベントのショートカット（Delete / Ctrl+D）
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
      if (!selectedEvent) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
      } else if ((e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleDuplicateSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEvent, handleDeleteSelected, handleDuplicateSelected]);

  // イベントの実再生長（拍）を算出（リバース・通常ともに波形テールを描画）
  const getEventVisualBeats = useCallback(
    (ev: OneShotEvent, sample: OneShotSample): number => {
      const buf = audioBufferCache.getBuffer(sample.fileId);
      if (!buf) return 0.5;
      const rate = Math.pow(2, ev.semitoneOffset / 12);
      const sec = buf.duration / rate;
      const beats = sec / (60 / project.bpm);
      return Math.max(0.2, Math.min(32, beats));
    },
    [project.bpm, cacheVersion]
  );

  // --- ベースCanvas描画 ---
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(canvasHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0a0a0c';
    ctx.fillRect(0, 0, viewportWidth, canvasHeight);

    const visibleStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visibleEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    // 1. サンプル行の背景
    if (rowCount > 0) {
      for (let i = 0; i < rowCount; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#111115' : '#0d0d11';
        ctx.fillRect(0, i * ROW_HEIGHT, viewportWidth, ROW_HEIGHT);
      }
    }

    // 交互小節シェーディング
    const startBar = Math.floor(visibleStartBeat / 4);
    const endBar = Math.ceil(visibleEndBeat / 4);
    for (let bar = startBar; bar <= endBar; bar++) {
      if (bar % 2 === 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.018)';
        ctx.fillRect(beatToX(bar * 4), 0, 4 * pixelsPerBeat, canvasHeight);
      }
    }

    // ループ範囲ハイライト
    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.06)';
      ctx.fillRect(lx1, 0, lx2 - lx1, canvasHeight);
    }

    // 縦グリッド線（1/4拍線もズームに応じて薄く表示）
    const showSubGrid = pixelsPerBeat * gridStep >= 9;
    if (showSubGrid && gridStep < 1) {
      const startStepIdx = Math.max(0, Math.floor(visibleStartBeat / gridStep));
      const endStepIdx = Math.min(
        Math.ceil(totalBeats / gridStep),
        Math.ceil(visibleEndBeat / gridStep)
      );
      ctx.beginPath();
      for (let i = startStepIdx; i <= endStepIdx; i++) {
        const b = i * gridStep;
        if (Math.abs(b - Math.round(b)) < 0.001) continue;
        const x = Math.round(beatToX(b)) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvasHeight);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.028)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (let beat = visibleStartBeat; beat <= visibleEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvasHeight);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 横区切り線
    for (let i = 1; i < rowCount; i++) {
      const y = i * ROW_HEIGHT + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(viewportWidth, y);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // サンプル未登録時の案内テキスト
    if (rowCount === 0) {
      ctx.fillStyle = '#71717a';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        '上の「+ 単音WAV/MP3追加」またはウィンドウへのドラッグ＆ドロップで単音を追加し、1/4拍グリッドへ自由に配置できます',
        16,
        40
      );
      return;
    }

    // 2. 配置済み単音イベント描画
    const drag = dragRef.current;
    for (const rawEv of track.events) {
      const rowIdx = sampleIndexMap.get(rawEv.sampleId);
      const sample = sampleById.get(rawEv.sampleId);
      if (rowIdx === undefined || !sample) continue;

      const beat = drag && drag.eventId === rawEv.id ? drag.previewBeat : rawEv.beat;
      const visualBeats = getEventVisualBeats(rawEv, sample);
      const x = beatToX(beat);
      const tailW = Math.max(12, visualBeats * pixelsPerBeat);
      if (x + tailW < 0 || x > viewportWidth) continue;

      const y = rowIdx * ROW_HEIGHT + 4;
      const h = ROW_HEIGHT - 8;
      const isSelected = rawEv.id === selectedEventId;
      const color = track.muted ? '#71717a' : sample.color;
      const ampRatio = Math.max(0.25, Math.min(1.0, rawEv.volume));
      const barH = Math.max(6, h * ampRatio);
      const barTop = y + (h - barH);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, tailW, h, 4);
      ctx.clip();

      // 音の減衰／リバース立ち上がり形状の背景ガイド
      ctx.fillStyle = `${color}28`;
      ctx.fillRect(x, y, tailW, h);

      ctx.beginPath();
      if (rawEv.reverse) {
        // 逆再生：左から右へ盛り上がる楔形
        ctx.moveTo(x, y + h);
        ctx.lineTo(x + tailW, barTop);
        ctx.lineTo(x + tailW, y + h);
      } else {
        // 通常：先頭が強く右へ減衰する楔形
        ctx.moveTo(x, barTop);
        ctx.lineTo(x + tailW, y + h);
        ctx.lineTo(x, y + h);
      }
      ctx.closePath();
      ctx.fillStyle = `${color}66`;
      ctx.fill();

      // 先頭の発音マーカー（クリック判定の目印）
      const headW = Math.min(tailW, Math.max(7, pixelsPerBeat * 0.22));
      ctx.fillStyle = color;
      ctx.fillRect(x, barTop, headW, barH);

      // ピッチ・リバースのバッジ表示
      const tags: string[] = [];
      if (rawEv.reverse) tags.push('REV');
      if (rawEv.semitoneOffset !== 0) {
        tags.push(
          rawEv.semitoneOffset > 0
            ? `+${rawEv.semitoneOffset}`
            : `${rawEv.semitoneOffset}`
        );
      }
      if (tags.length > 0 && tailW >= 24) {
        ctx.fillStyle = '#fafafa';
        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(tags.join(' '), x + headW + 3, y + 15);
      }

      ctx.restore();

      // 外枠
      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, tailW - 1, h - 1, 4);
      ctx.strokeStyle = isSelected ? '#ffffff' : `${color}cc`;
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
    }
  }, [
    project.loopEnabled,
    project.loopStartBeat,
    project.loopEndBeat,
    track.events,
    track.muted,
    track.samples,
    rowCount,
    canvasHeight,
    viewportWidth,
    pixelsPerBeat,
    scrollLeft,
    totalBeats,
    gridStep,
    selectedEventId,
    sampleIndexMap,
    sampleById,
    getEventVisualBeats,
    renderTick,
  ]);

  // --- 60fps 赤線再生ヘッド ---
  useEffect(() => {
    const canvas = playheadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(canvasHeight * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, canvasHeight);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, canvasHeight);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, canvasHeight, pixelsPerBeat, scrollLeft]);

  const getPointerCoords = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = baseCanvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));
    const rowIdx = Math.floor(y / ROW_HEIGHT);
    return { x, y, beat, rowIdx };
  };

  const hitTestEvent = (x: number, rowIdx: number): OneShotEvent | null => {
    if (rowIdx < 0 || rowIdx >= track.samples.length) return null;
    const sample = track.samples[rowIdx];
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const minHitWidth = Math.max(14, pixelsPerBeat * gridStep * 0.9);

    for (let i = track.events.length - 1; i >= 0; i--) {
      const ev = track.events[i];
      if (ev.sampleId !== sample.id) continue;
      const x1 = beatToX(ev.beat);
      const visualW = getEventVisualBeats(ev, sample) * pixelsPerBeat;
      const hitW = Math.min(Math.max(minHitWidth, visualW), Math.max(minHitWidth, 42));
      if (x >= x1 - 3 && x <= x1 + hitW + 2) {
        return ev;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (track.samples.length === 0) return;
    const { x, beat, rowIdx } = getPointerCoords(e);
    if (rowIdx < 0 || rowIdx >= track.samples.length) return;

    // 右クリックで即削除
    if (e.button === 2) {
      const hit = hitTestEvent(x, rowIdx);
      if (hit) {
        e.preventDefault();
        removeOneShotEvent(hit.id);
        if (selectedEventId === hit.id) setSelectedEventId(null);
      }
      return;
    }

    if (e.button !== 0) return;
    const sample = track.samples[rowIdx];
    const hit = hitTestEvent(x, rowIdx);

    if (hit) {
      setSelectedEventId(hit.id);
      triggerPreview(sample, {
        volume: hit.volume,
        semitoneOffset: hit.semitoneOffset,
        reverse: hit.reverse,
      });
      dragRef.current = {
        eventId: hit.id,
        originBeat: hit.beat,
        pointerStartBeat: beat,
        previewBeat: hit.beat,
        moved: false,
      };
      setCursorStyle('grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // 空きマスをクリック → 1/4拍（または選択グリッド）に新規配置＆試聴
    const snapped = snapBeat(
      Math.floor(beat / gridStep) * gridStep,
      gridStep,
      e.altKey
    );
    const clampedBeat = Math.max(0, Math.min(totalBeats - 0.25, snapped));
    const newEvent: OneShotEvent = {
      id: crypto.randomUUID(),
      sampleId: sample.id,
      beat: clampedBeat,
      volume: 1.0,
      semitoneOffset: 0,
      reverse: false,
    };
    addOneShotEvent(newEvent);
    setSelectedEventId(newEvent.id);
    triggerPreview(sample);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, beat, rowIdx } = getPointerCoords(e);
    const drag = dragRef.current;

    if (!drag) {
      const hit = hitTestEvent(x, rowIdx);
      setCursorStyle(hit ? 'grab' : 'crosshair');
      return;
    }

    const delta = beat - drag.pointerStartBeat;
    const raw = Math.max(0, drag.originBeat + delta);
    const nextBeat = Math.min(totalBeats - 0.25, snapBeat(raw, gridStep, e.altKey));
    if (Math.abs(nextBeat - drag.previewBeat) > 0.001) {
      drag.moved = true;
      drag.previewBeat = nextBeat;
      setRenderTick((t) => t + 1);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setCursorStyle('crosshair');

    if (drag.moved) {
      updateOneShotEvent(drag.eventId, { beat: drag.previewBeat });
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

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 上部バー：単音WAV/MP3追加・グリッド設定 */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-teal-300">One-Shot Sampler</span>
          <label className="px-2.5 py-1 bg-teal-600 hover:bg-teal-500 text-neutral-950 font-bold rounded cursor-pointer transition-colors">
            + 単音WAV/MP3追加（複数可）
            <input
              type="file"
              accept="audio/*"
              multiple
              onChange={onUploadOneShots}
              className="hidden"
            />
          </label>
          <span className="text-[11px] text-neutral-400">
            左クリック: 配置/選択 ・ ドラッグ: 移動 ・ 右クリック: 削除
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-neutral-500">
            {track.samples.length} samples / {track.events.length} hits
          </span>
          <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <span className="text-[10px] text-neutral-500 px-1.5">グリッド</span>
            {(
              [
                { val: 0.25, label: '1/4拍' },
                { val: 0.5, label: '1/2拍' },
                { val: 1, label: '1拍' },
              ] as const
            ).map((g) => (
              <button
                key={g.val}
                type="button"
                onClick={() => setGridStep(g.val)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                  gridStep === g.val
                    ? 'bg-teal-500 text-neutral-950 font-bold'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* メイン領域：左トラック全体(94px) ＋ 右同期スクロール(サンプル名154px + Canvas) */}
      <div className="flex select-none">
        {/* トラック共通コントロール（固定幅94px） */}
        <div
          style={{ width: LEFT_TRACK_CTRL_WIDTH }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 px-2 py-2 flex flex-col justify-between min-h-[72px]"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-bold text-teal-300 leading-tight">
              OneShot
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => updateOneShotTrack({ muted: !track.muted })}
                title="単音トラックをミュート"
                className={`w-4 h-4 text-[9px] rounded font-bold ${
                  track.muted
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-800 text-neutral-400'
                }`}
              >
                M
              </button>
              <button
                type="button"
                onClick={() => updateOneShotTrack({ solo: !track.solo })}
                title="単音トラックをソロ"
                className={`w-4 h-4 text-[9px] rounded font-bold ${
                  track.solo
                    ? 'bg-yellow-500 text-black'
                    : 'bg-neutral-800 text-neutral-400'
                }`}
              >
                S
              </button>
            </div>
          </div>

          <div className="space-y-1 text-[9px] text-neutral-400 mt-1">
            <label className="block">
              <div className="flex justify-between">
                <span>Vol</span>
                <span className="font-mono text-neutral-300">
                  {Math.round(track.volume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={track.volume}
                onChange={(e) =>
                  updateOneShotTrack({ volume: Number(e.target.value) })
                }
                className="w-full accent-teal-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between">
                <span>Duck</span>
                <span className="font-mono text-neutral-300">
                  {Math.round(track.duckingAmount * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={track.duckingAmount}
                onChange={(e) =>
                  updateOneShotTrack({ duckingAmount: Number(e.target.value) })
                }
                className="w-full accent-pink-500"
              />
            </label>
          </div>
        </div>

        {/* 右側：サンプル名列(154px) + Canvas を一体で縦スクロール同期 */}
        <div
          style={{ maxHeight: maxScrollContainerHeight }}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden flex bg-neutral-950"
        >
          {/* サンプル一覧（154px：94+154=248pxで他トラックの左ヘッダーと完全整列） */}
          <div
            style={{ width: SAMPLE_LIST_WIDTH, minHeight: canvasHeight }}
            className="shrink-0 bg-neutral-900 border-r border-neutral-800 flex flex-col"
          >
            {track.samples.length === 0 ? (
              <div className="flex-1 flex items-center justify-center px-2 text-[10px] text-neutral-500 text-center">
                サンプル未登録
              </div>
            ) : (
              track.samples.map((sample, idx) => (
                <div
                  key={sample.id}
                  style={{ height: ROW_HEIGHT }}
                  className={`px-1.5 flex items-center gap-1 text-[10px] ${
                    idx > 0 ? 'border-t border-neutral-800/80' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => triggerPreview(sample)}
                    title={`${sample.name} を試聴`}
                    style={{ color: sample.color }}
                    className="w-4 h-4 shrink-0 flex items-center justify-center rounded bg-neutral-800 hover:bg-neutral-700 text-[9px]"
                  >
                    ▶
                  </button>
                  <span
                    className="flex-1 min-w-0 truncate text-neutral-200 font-medium"
                    title={sample.name}
                  >
                    {sample.name}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={sample.gain}
                    onChange={(e) =>
                      updateOneShotSample(sample.id, {
                        gain: Number(e.target.value),
                      })
                    }
                    title={`サンプル音量 (${Math.round(sample.gain * 100)}%)`}
                    className="w-10 shrink-0 accent-teal-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      removeOneShotSample(sample.id);
                      if (selectedEvent?.sampleId === sample.id) {
                        setSelectedEventId(null);
                      }
                    }}
                    title="このサンプルと配置済みイベントを削除"
                    className="w-4 h-4 shrink-0 text-neutral-500 hover:text-red-400 text-xs leading-none"
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>

          {/* タイムライン同期 2層Canvas */}
          <div
            ref={viewportRef}
            onWheel={handleWheel}
            style={{ height: canvasHeight }}
            className="relative flex-1 min-w-0 overflow-hidden bg-neutral-950"
          >
            <canvas
              ref={baseCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                width: viewportWidth,
                height: canvasHeight,
                cursor: cursorStyle,
                touchAction: 'none',
              }}
              className="block"
            />
            <canvas
              ref={playheadCanvasRef}
              style={{ width: viewportWidth, height: canvasHeight }}
              className="pointer-events-none absolute inset-0 block"
            />
          </div>
        </div>
      </div>

      {/* 下部インスペクター：選択単音の個別調整（音量・ピッチ・逆再生） */}
      <div className="px-3 py-2 bg-neutral-950/90 border-t border-neutral-800 text-xs">
        {!selectedEvent || !selectedSample ? (
          <div className="text-[11px] text-neutral-500 flex items-center justify-between">
            <span>
              配置した単音をクリックすると、個別の「音量」「ピッチ（半音）」「逆再生（リバース）」を調整できます。
            </span>
            <span className="font-mono text-[10px] hidden sm:inline">
              Alt押下でスナップ解除 / 右クリックで即削除
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span
              style={{ backgroundColor: selectedSample.color }}
              className="px-2 py-0.5 rounded font-bold text-[11px] text-neutral-950 max-w-[160px] truncate"
            >
              {selectedSample.name}
            </span>

            <label className="flex items-center gap-1">
              <span className="text-neutral-400">拍位置</span>
              <input
                type="number"
                min={0}
                max={totalBeats - 0.25}
                step={0.25}
                value={Number(selectedEvent.beat.toFixed(2))}
                onChange={(e) =>
                  updateOneShotEvent(selectedEvent.id, {
                    beat: Number(e.target.value) || 0,
                  })
                }
                className="w-16 px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
              />
            </label>

            <label className="flex items-center gap-1.5">
              <span className="text-neutral-400">音量</span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={selectedEvent.volume}
                onChange={(e) =>
                  updateOneShotEvent(selectedEvent.id, {
                    volume: Number(e.target.value),
                  })
                }
                className="w-20 accent-teal-400"
              />
              <span className="font-mono text-[11px] text-neutral-300 w-9">
                {Math.round(selectedEvent.volume * 100)}%
              </span>
            </label>

            <label className="flex items-center gap-1.5">
              <span className="text-neutral-400">ピッチ</span>
              <input
                type="range"
                min={-12}
                max={12}
                step={1}
                value={selectedEvent.semitoneOffset}
                onChange={(e) =>
                  updateOneShotEvent(selectedEvent.id, {
                    semitoneOffset: Number(e.target.value),
                  })
                }
                className="w-24 accent-amber-400"
              />
              <span className="font-mono text-[11px] text-amber-300 w-9">
                {selectedEvent.semitoneOffset > 0
                  ? `+${selectedEvent.semitoneOffset}`
                  : selectedEvent.semitoneOffset}
                st
              </span>
              {selectedEvent.semitoneOffset !== 0 && (
                <button
                  type="button"
                  onClick={() =>
                    updateOneShotEvent(selectedEvent.id, { semitoneOffset: 0 })
                  }
                  className="text-[10px] text-neutral-400 hover:text-white underline"
                >
                  0に戻す
                </button>
              )}
            </label>

            <button
              type="button"
              onClick={() => {
                const nextRev = !selectedEvent.reverse;
                updateOneShotEvent(selectedEvent.id, { reverse: nextRev });
                triggerPreview(selectedSample, {
                  volume: selectedEvent.volume,
                  semitoneOffset: selectedEvent.semitoneOffset,
                  reverse: nextRev,
                });
              }}
              className={`px-2.5 py-0.5 rounded text-[11px] font-bold border transition-colors ${
                selectedEvent.reverse
                  ? 'bg-pink-600 border-pink-400 text-white'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:border-neutral-500'
              }`}
            >
              逆再生 {selectedEvent.reverse ? 'ON' : 'OFF'}
            </button>

            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  triggerPreview(selectedSample, {
                    volume: selectedEvent.volume,
                    semitoneOffset: selectedEvent.semitoneOffset,
                    reverse: selectedEvent.reverse,
                  })
                }
                className="px-2 py-0.5 rounded bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 border border-teal-600/60 text-[11px] font-semibold"
              >
                ▶ 試聴
              </button>
              <button
                type="button"
                onClick={handleDuplicateSelected}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px]"
              >
                複製
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300 border border-neutral-700 text-[11px]"
              >
                削除
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};