import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import {
  BUILTIN_PRESET_META,
  CHORD_PROGRESSIONS,
  computeSnareRollHits,
  getChordProgressionById,
  getHatPresetById,
  HAT_PRESETS,
  midiToNoteName,
  resolveProgressionChords,
} from '../audio/SynthPresets';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { BuiltinEvent, BuiltinEventType, HatPresetType } from '../types/project';

const LANE_HEIGHT = 32;
const TOTAL_CANVAS_HEIGHT = LANE_HEIGHT * BUILTIN_PRESET_META.length; // 160px
const EDGE_HIT_PX = 7;
const MIN_EVENT_BEATS = 0.25;
const QUICK_BAR_LENGTHS = [
  { label: '1拍', beats: 1 },
  { label: '1小節', beats: 4 },
  { label: '2小節', beats: 8 },
  { label: '4小節', beats: 16 },
  { label: '8小節', beats: 32 },
];
const KEY_ROOT_OPTIONS = Array.from({ length: 24 }, (_, i) => 48 + i); // C3 ~ B4

interface SynthPresetPanelProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onStatusMessage: (msg: string) => void;
}

type DragSession =
  | {
      kind: 'move';
      eventId: string;
      originStartBeat: number;
      pointerStartBeat: number;
      preview: BuiltinEvent;
    }
  | {
      kind: 'resize-left';
      eventId: string;
      origin: BuiltinEvent;
      pointerStartBeat: number;
      preview: BuiltinEvent;
    }
  | {
      kind: 'resize-right';
      eventId: string;
      origin: BuiltinEvent;
      pointerStartBeat: number;
      preview: BuiltinEvent;
    };

const LANE_INDEX_BY_TYPE: Record<BuiltinEventType, number> = {
  'riser-noise': 0,
  impact: 1,
  'snare-buildup': 2,
  'offbeat-hat': 3,
  'supersaw-chords': 4,
};

function snapBeat(beat: number, step: number, bypass: boolean): number {
  if (bypass || step <= 0) return Math.max(0, Math.round(beat * 100) / 100);
  return Math.max(0, Math.round(beat / step) * step);
}

export const SynthPresetPanel: React.FC<SynthPresetPanelProps> = ({
  pixelsPerBeat,
  scrollLeft,
  onScrollLeftChange,
  onZoomChange,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateBuiltinTrack = useProjectStore((s) => s.updateBuiltinTrack);
  const setBuiltinLaneVolume = useProjectStore((s) => s.setBuiltinLaneVolume);
  const toggleBuiltinLaneMute = useProjectStore((s) => s.toggleBuiltinLaneMute);
  const addBuiltinEvent = useProjectStore((s) => s.addBuiltinEvent);
  const updateBuiltinEvent = useProjectStore((s) => s.updateBuiltinEvent);
  const removeBuiltinEvent = useProjectStore((s) => s.removeBuiltinEvent);
  const duplicateBuiltinEvent = useProjectStore((s) => s.duplicateBuiltinEvent);

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [snapBeats, setSnapBeats] = useState<number>(1);
  const [defaultProgressionId, setDefaultProgressionId] = useState<string>('frenchcore-minor');
  const [defaultKeyRoot, setDefaultKeyRoot] = useState<number>(53);
  const [defaultScale, setDefaultScale] = useState<'major' | 'minor'>('minor');
  const [defaultHatPreset, setDefaultHatPreset] = useState<HatPresetType>('909-open');
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [cursorStyle, setCursorStyle] = useState<string>('default');
  const [renderTick, setRenderTick] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  const totalBeats = project.totalBars * 4;
  const builtinTrack = project.builtinTrack;

  const selectedEvent = useMemo(
    () => builtinTrack.events.find((e) => e.id === selectedEventId) ?? null,
    [builtinTrack.events, selectedEventId]
  );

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

  const handleAddPreset = useCallback(
    (type: BuiltinEventType, explicitBeat?: number) => {
      const meta = BUILTIN_PRESET_META.find((m) => m.type === type)!;
      const rawBeat = explicitBeat ?? audioEngine.getCurrentBeat();
      const snappedStart = snapBeat(rawBeat, snapBeats, false);
      const startBeat = Math.max(0, Math.min(totalBeats - 1, snappedStart));
      const durationBeats = Math.min(meta.defaultDurationBeats, totalBeats - startBeat);

      const params: BuiltinEvent['params'] = {};
      if (type === 'snare-buildup') {
        params.maxDivision = 32;
        params.pitchRiseSemitones = 12;
      } else if (type === 'offbeat-hat') {
        params.hatPreset = defaultHatPreset;
        params.hatDecay = 1.0;
      } else if (type === 'supersaw-chords') {
        params.progressionId = defaultProgressionId;
        params.keyRoot = defaultKeyRoot;
        params.scale = defaultScale;
      }

      const nextEvent: BuiltinEvent = {
        id: crypto.randomUUID(),
        type,
        startBeat,
        durationBeats,
        volume: meta.defaultVolume,
        params,
      };

      addBuiltinEvent(nextEvent);
      setSelectedEventId(nextEvent.id);
      onStatusMessage(
        `${meta.label} を拍 ${startBeat.toFixed(2)} に追加しました（長さ ${durationBeats}拍）`
      );
    },
    [
      snapBeats,
      totalBeats,
      defaultHatPreset,
      defaultProgressionId,
      defaultKeyRoot,
      defaultScale,
      addBuiltinEvent,
      onStatusMessage,
    ]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedEvent) return;
    const newId = duplicateBuiltinEvent(selectedEvent.id);
    if (newId) {
      setSelectedEventId(newId);
      onStatusMessage('内蔵シンセイベントを複製しました。');
    }
  }, [selectedEvent, duplicateBuiltinEvent, onStatusMessage]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedEvent) return;
    removeBuiltinEvent(selectedEvent.id);
    setSelectedEventId(null);
    onStatusMessage('内蔵シンセイベントを削除しました。');
  }, [selectedEvent, removeBuiltinEvent, onStatusMessage]);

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

  const getDisplayEvent = useCallback((ev: BuiltinEvent): BuiltinEvent => {
    const drag = dragRef.current;
    if (drag && drag.eventId === ev.id) return drag.preview;
    return ev;
  }, []);

  // --- ベースCanvas描画 ---
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(TOTAL_CANVAS_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0a0a0c';
    ctx.fillRect(0, 0, viewportWidth, TOTAL_CANVAS_HEIGHT);

    const visibleStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visibleEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    for (let i = 0; i < BUILTIN_PRESET_META.length; i++) {
      const y = i * LANE_HEIGHT;
      ctx.fillStyle = i % 2 === 0 ? '#111115' : '#0d0d11';
      ctx.fillRect(0, y, viewportWidth, LANE_HEIGHT);
    }

    const startBar = Math.floor(visibleStartBeat / 4);
    const endBar = Math.ceil(visibleEndBeat / 4);
    for (let bar = startBar; bar <= endBar; bar++) {
      if (bar % 2 === 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.018)';
        ctx.fillRect(beatToX(bar * 4), 0, 4 * pixelsPerBeat, TOTAL_CANVAS_HEIGHT);
      }
    }

    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.06)';
      ctx.fillRect(lx1, 0, lx2 - lx1, TOTAL_CANVAS_HEIGHT);
    }

    for (let beat = visibleStartBeat; beat <= visibleEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, TOTAL_CANVAS_HEIGHT);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (let i = 1; i < BUILTIN_PRESET_META.length; i++) {
      const y = i * LANE_HEIGHT + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(viewportWidth, y);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (const rawEv of builtinTrack.events) {
      const ev = getDisplayEvent(rawEv);
      const laneIdx = LANE_INDEX_BY_TYPE[ev.type];
      const meta = BUILTIN_PRESET_META[laneIdx];
      const x = beatToX(ev.startBeat);
      const w = Math.max(6, ev.durationBeats * pixelsPerBeat);
      if (x + w < 0 || x > viewportWidth) continue;

      const y = laneIdx * LANE_HEIGHT + 3;
      const h = LANE_HEIGHT - 6;
      const isSelected = ev.id === selectedEventId;
      const isLaneMuted =
        builtinTrack.muted || Boolean(builtinTrack.laneMuted?.[ev.type]);
      const baseColor = isLaneMuted ? '#71717a' : meta.color;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.clip();

      ctx.fillStyle = isLaneMuted ? 'rgba(63,63,70,0.45)' : `${baseColor}2b`;
      ctx.fillRect(x, y, w, h);

      if (ev.type === 'riser-noise') {
        ctx.beginPath();
        ctx.moveTo(x, y + h);
        ctx.lineTo(x + w, y + 3);
        ctx.lineTo(x + w, y + h);
        ctx.closePath();
        ctx.fillStyle = `${baseColor}55`;
        ctx.fill();
      } else if (ev.type === 'impact') {
        ctx.beginPath();
        ctx.moveTo(x, y + 2);
        ctx.quadraticCurveTo(x + Math.min(w * 0.35, 36), y + h * 0.85, x + w, y + h);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        ctx.fillStyle = `${baseColor}66`;
        ctx.fill();
      } else if (ev.type === 'snare-buildup') {
        const hits = computeSnareRollHits(ev.durationBeats, ev.params.maxDivision ?? 32);
        ctx.fillStyle = `${baseColor}88`;
        for (const hit of hits) {
          const hx = beatToX(ev.startBeat + hit.offsetBeat);
          if (hx < 0 || hx > viewportWidth) continue;
          const barH = Math.max(4, h * (0.35 + 0.6 * hit.progress));
          ctx.fillRect(hx, y + h - barH, 1.5, barH);
        }
      } else if (ev.type === 'offbeat-hat') {
        ctx.fillStyle = `${baseColor}99`;
        const firstW = Math.floor(ev.startBeat);
        const lastW = Math.ceil(ev.startBeat + ev.durationBeats);
        for (let b = firstW; b <= lastW; b++) {
          const hb = b + 0.5;
          if (hb < ev.startBeat - 1e-5 || hb >= ev.startBeat + ev.durationBeats - 1e-5) {
            continue;
          }
          const hx = beatToX(hb);
          if (hx < 0 || hx > viewportWidth) continue;
          ctx.fillRect(hx - 1, y + 5, 2, h - 10);
        }
      } else if (ev.type === 'supersaw-chords') {
        const chords = resolveProgressionChords(
          ev.params.progressionId,
          ev.params.keyRoot ?? 53,
          ev.params.scale
        );
        const segW = w / 4;
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        chords.forEach((chord, cIdx) => {
          const sx = x + cIdx * segW;
          if (cIdx > 0) {
            ctx.beginPath();
            ctx.moveTo(sx, y);
            ctx.lineTo(sx, y + h);
            ctx.strokeStyle = `${baseColor}66`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
          if (segW >= 26) {
            ctx.fillStyle = '#f5f3ff';
            ctx.fillText(chord.label, sx + 5, y + 17);
          }
        });
      }

      if (ev.type !== 'supersaw-chords' && w >= 36) {
        ctx.fillStyle = '#f4f4f5';
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        let suffix = '';
        if (ev.type === 'snare-buildup') {
          suffix = ` (1/${ev.params.maxDivision ?? 32})`;
        } else if (ev.type === 'offbeat-hat') {
          suffix = ` [${getHatPresetById(ev.params.hatPreset).shortLabel}]`;
        }
        ctx.fillText(`${meta.shortLabel}${suffix}`, Math.max(x + 5, 4), y + 16);
      }

      ctx.restore();

      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 4);
      ctx.strokeStyle = isSelected ? '#ffffff' : baseColor;
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();

      if (isSelected && w >= 18) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillRect(x + 2, y + 5, 2.5, h - 10);
        ctx.fillRect(x + w - 4.5, y + 5, 2.5, h - 10);
      }
    }
  }, [
    project.loopEnabled,
    project.loopStartBeat,
    project.loopEndBeat,
    builtinTrack.events,
    builtinTrack.muted,
    builtinTrack.laneMuted,
    viewportWidth,
    pixelsPerBeat,
    scrollLeft,
    totalBeats,
    selectedEventId,
    renderTick,
    getDisplayEvent,
  ]);

  useEffect(() => {
    const canvas = playheadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(TOTAL_CANVAS_HEIGHT * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, TOTAL_CANVAS_HEIGHT);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, TOTAL_CANVAS_HEIGHT);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, pixelsPerBeat, scrollLeft]);

  const getPointerCoords = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = baseCanvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));
    const laneIdx = Math.max(
      0,
      Math.min(BUILTIN_PRESET_META.length - 1, Math.floor(y / LANE_HEIGHT))
    );
    return { x, y, beat, laneIdx };
  };

  const hitTestEvent = (x: number, laneIdx: number) => {
    const targetType = BUILTIN_PRESET_META[laneIdx].type;
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    for (let i = builtinTrack.events.length - 1; i >= 0; i--) {
      const ev = builtinTrack.events[i];
      if (ev.type !== targetType) continue;
      const x1 = beatToX(ev.startBeat);
      const x2 = x1 + Math.max(6, ev.durationBeats * pixelsPerBeat);
      if (x >= x1 - 2 && x <= x2 + 2) {
        if (x2 - x1 >= 16 && x <= x1 + EDGE_HIT_PX) {
          return { mode: 'resize-left' as const, ev };
        }
        if (x2 - x1 >= 16 && x >= x2 - EDGE_HIT_PX) {
          return { mode: 'resize-right' as const, ev };
        }
        return { mode: 'move' as const, ev };
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { x, beat, laneIdx } = getPointerCoords(e);
    const hit = hitTestEvent(x, laneIdx);

    if (!hit) {
      setSelectedEventId(null);
      return;
    }

    setSelectedEventId(hit.ev.id);
    if (hit.mode === 'move') {
      dragRef.current = {
        kind: 'move',
        eventId: hit.ev.id,
        originStartBeat: hit.ev.startBeat,
        pointerStartBeat: beat,
        preview: { ...hit.ev },
      };
      setCursorStyle('grabbing');
    } else if (hit.mode === 'resize-left') {
      dragRef.current = {
        kind: 'resize-left',
        eventId: hit.ev.id,
        origin: { ...hit.ev },
        pointerStartBeat: beat,
        preview: { ...hit.ev },
      };
      setCursorStyle('ew-resize');
    } else {
      dragRef.current = {
        kind: 'resize-right',
        eventId: hit.ev.id,
        origin: { ...hit.ev },
        pointerStartBeat: beat,
        preview: { ...hit.ev },
      };
      setCursorStyle('ew-resize');
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, beat, laneIdx } = getPointerCoords(e);
    const drag = dragRef.current;

    if (!drag) {
      const hit = hitTestEvent(x, laneIdx);
      if (!hit) setCursorStyle('default');
      else if (hit.mode === 'move') setCursorStyle('grab');
      else setCursorStyle('ew-resize');
      return;
    }

    if (drag.kind === 'move') {
      const delta = beat - drag.pointerStartBeat;
      const rawStart = Math.max(0, drag.originStartBeat + delta);
      const snapped = snapBeat(rawStart, snapBeats, e.altKey);
      drag.preview = {
        ...drag.preview,
        startBeat: Math.max(0, Math.min(totalBeats - drag.preview.durationBeats, snapped)),
      };
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'resize-left') {
      const orig = drag.origin;
      const origEnd = orig.startBeat + orig.durationBeats;
      const rawStart = orig.startBeat + (beat - drag.pointerStartBeat);
      const snapped = snapBeat(rawStart, snapBeats, e.altKey);
      const clampedStart = Math.max(0, Math.min(origEnd - MIN_EVENT_BEATS, snapped));
      drag.preview = {
        ...orig,
        startBeat: clampedStart,
        durationBeats: origEnd - clampedStart,
      };
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.kind === 'resize-right') {
      const orig = drag.origin;
      const rawEnd = orig.startBeat + orig.durationBeats + (beat - drag.pointerStartBeat);
      const snappedEnd = snapBeat(rawEnd, snapBeats, e.altKey);
      const nextDur = Math.max(
        MIN_EVENT_BEATS,
        Math.min(totalBeats - orig.startBeat, snappedEnd - orig.startBeat)
      );
      drag.preview = {
        ...orig,
        durationBeats: nextDur,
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

    updateBuiltinEvent(drag.eventId, {
      startBeat: drag.preview.startBeat,
      durationBeats: drag.preview.durationBeats,
    });
    setRenderTick((t) => t + 1);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, beat, laneIdx } = getPointerCoords(e);
    if (hitTestEvent(x, laneIdx)) return;
    handleAddPreset(BUILTIN_PRESET_META[laneIdx].type, beat);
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

  const selectedChordsPreview = useMemo(() => {
    if (!selectedEvent || selectedEvent.type !== 'supersaw-chords') return null;
    return resolveProgressionChords(
      selectedEvent.params.progressionId,
      selectedEvent.params.keyRoot ?? 53,
      selectedEvent.params.scale
    );
  }, [selectedEvent]);

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 上部バー：ワンクリック追加＆既定設定 */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono font-bold text-[11px] text-violet-300 mr-1">
            + 再生ヘッドに追加:
          </span>
          {BUILTIN_PRESET_META.map((meta) => (
            <button
              key={meta.type}
              onClick={() => handleAddPreset(meta.type)}
              title={`${meta.description}（再生ヘッド位置へワンクリック配置）`}
              className="px-2 py-1 rounded bg-neutral-950 hover:bg-neutral-800 border border-neutral-700/80 flex items-center gap-1.5 text-[11px] font-semibold transition-colors"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: meta.color }}
              />
              <span>{meta.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded px-1.5 py-0.5 text-[11px]">
            <span className="text-emerald-300 font-semibold">Hat</span>
            <select
              value={defaultHatPreset}
              onChange={(e) => setDefaultHatPreset(e.target.value as HatPresetType)}
              className="bg-neutral-900 text-neutral-100 rounded px-1 py-0.5 border border-neutral-700 text-[11px]"
              title="新規追加時のハイハット音色"
            >
              {HAT_PRESETS.map((hp) => (
                <option key={hp.id} value={hp.id}>
                  {hp.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded px-1.5 py-0.5 text-[11px]">
            <span className="text-violet-300 font-semibold">Chord既定</span>
            <select
              value={defaultProgressionId}
              onChange={(e) => {
                const nextId = e.target.value;
                setDefaultProgressionId(nextId);
                setDefaultScale(getChordProgressionById(nextId).defaultScale);
              }}
              className="bg-neutral-900 text-neutral-100 rounded px-1 py-0.5 border border-neutral-700 text-[11px]"
            >
              {CHORD_PROGRESSIONS.map((prog) => (
                <option key={prog.id} value={prog.id}>
                  {prog.name} ({prog.romanLabel})
                </option>
              ))}
            </select>
            <select
              value={defaultKeyRoot}
              onChange={(e) => setDefaultKeyRoot(Number(e.target.value))}
              className="bg-neutral-900 text-neutral-100 rounded px-1 py-0.5 border border-neutral-700 font-mono text-[11px]"
            >
              {KEY_ROOT_OPTIONS.map((midi) => (
                <option key={midi} value={midi}>
                  {midiToNoteName(midi)}
                </option>
              ))}
            </select>
            <button
              onClick={() =>
                setDefaultScale((s) => (s === 'minor' ? 'major' : 'minor'))
              }
              className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono text-[10px] text-violet-200 border border-neutral-700"
            >
              {defaultScale === 'minor' ? 'Min' : 'Maj'}
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <button
              onClick={() => setSnapBeats(1)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                snapBeats === 1
                  ? 'bg-violet-600 text-white font-bold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              1拍
            </button>
            <button
              onClick={() => setSnapBeats(0.25)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                snapBeats === 0.25
                  ? 'bg-violet-600 text-white font-bold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              1/4拍
            </button>
          </div>
        </div>
      </div>

      {/* メイン領域：左トラックヘッダー(248px: 全体 + サブレーン個別Vol/M) ＋ 右5サブレーンCanvas */}
      <div className="flex select-none">
        <div
          style={{ width: TIMELINE_HEADER_WIDTH, height: TOTAL_CANVAS_HEIGHT }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 flex"
        >
          {/* 左側：トラック全体（94px） */}
          <div className="w-[94px] shrink-0 px-2 py-2 flex flex-col justify-between border-r border-neutral-800/80">
            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-violet-300 leading-tight">
                  Synth
                </div>
                <div className="text-[9px] text-neutral-500 font-mono">
                  {builtinTrack.events.length} ev
                </div>
              </div>
              <button
                onClick={() => updateBuiltinTrack({ muted: !builtinTrack.muted })}
                title="Builtinトラック全体をミュート"
                className={`w-5 h-5 text-[10px] rounded font-bold shrink-0 ${
                  builtinTrack.muted
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-800 text-neutral-400 hover:text-neutral-200'
                }`}
              >
                M
              </button>
            </div>

            <div className="space-y-1.5 text-[9px] text-neutral-400">
              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>All</span>
                  <span className="font-mono text-neutral-300">
                    {Math.round(builtinTrack.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={builtinTrack.volume}
                  onChange={(e) =>
                    updateBuiltinTrack({ volume: Number(e.target.value) })
                  }
                  className="w-full accent-violet-400"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between">
                  <span>Duck</span>
                  <span className="font-mono text-neutral-300">
                    {Math.round(builtinTrack.duckingAmount * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={builtinTrack.duckingAmount}
                  onChange={(e) =>
                    updateBuiltinTrack({ duckingAmount: Number(e.target.value) })
                  }
                  className="w-full accent-pink-500"
                />
              </label>
            </div>

            <div className="text-[8px] text-neutral-500 leading-tight">
              Wクリックで直接配置
            </div>
          </div>

          {/* 右側：5サブレーン個別音量＆ミュート（154px） */}
          <div className="flex-1 flex flex-col min-w-0">
            {BUILTIN_PRESET_META.map((meta, idx) => {
              const laneVol = builtinTrack.laneVolumes?.[meta.type] ?? 1.0;
              const laneMuted = Boolean(builtinTrack.laneMuted?.[meta.type]);
              return (
                <div
                  key={meta.type}
                  style={{ height: LANE_HEIGHT }}
                  className={`px-1.5 flex items-center gap-1 text-[10px] ${
                    idx > 0 ? 'border-t border-neutral-800/80' : ''
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: laneMuted ? '#52525b' : meta.color }}
                  />
                  <span
                    className={`w-[38px] shrink-0 font-mono text-[9px] truncate ${
                      laneMuted ? 'text-neutral-600 line-through' : 'text-neutral-200'
                    }`}
                    title={meta.label}
                  >
                    {meta.shortLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleBuiltinLaneMute(meta.type)}
                    title={`${meta.label} レーンをミュート`}
                    className={`w-4 h-4 shrink-0 rounded text-[8px] font-bold ${
                      laneMuted
                        ? 'bg-red-600 text-white'
                        : 'bg-neutral-800 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    M
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={laneVol}
                    onChange={(e) =>
                      setBuiltinLaneVolume(meta.type, Number(e.target.value))
                    }
                    title={`${meta.label} 個別音量 (${Math.round(laneVol * 100)}%)`}
                    className="flex-1 min-w-0 accent-emerald-400"
                  />
                  <span className="w-[24px] shrink-0 text-right font-mono text-[9px] text-neutral-400">
                    {Math.round(laneVol * 100)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 右カラム：2層HTML5 Canvas */}
        <div
          ref={viewportRef}
          onWheel={handleWheel}
          className="relative flex-1 overflow-hidden bg-neutral-950"
          style={{ height: TOTAL_CANVAS_HEIGHT }}
        >
          <canvas
            ref={baseCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onDoubleClick={handleDoubleClick}
            style={{
              width: viewportWidth,
              height: TOTAL_CANVAS_HEIGHT,
              cursor: cursorStyle,
              touchAction: 'none',
            }}
            className="block"
          />
          <canvas
            ref={playheadCanvasRef}
            style={{ width: viewportWidth, height: TOTAL_CANVAS_HEIGHT }}
            className="pointer-events-none absolute inset-0 block"
          />
        </div>
      </div>

      {/* 選択イベント用インスペクター */}
      <div className="px-3 py-2 bg-neutral-950/90 border-t border-neutral-800 text-xs">
        {!selectedEvent ? (
          <div className="text-[11px] text-neutral-500 flex items-center justify-between">
            <span>
              タイムライン上の内蔵シンセイベントをクリックすると、音量・ハイハット音色・コード進行・ロール密度を編集できます。
            </span>
            <span className="font-mono text-[10px] hidden sm:inline">
              Alt押下でスナップ解除
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            {/* 共通パラメータ行 */}
            <div className="flex flex-wrap items-center gap-3">
              <span
                className="px-2 py-0.5 rounded font-mono font-bold text-[11px] text-neutral-950"
                style={{
                  backgroundColor:
                    BUILTIN_PRESET_META[LANE_INDEX_BY_TYPE[selectedEvent.type]].color,
                }}
              >
                {BUILTIN_PRESET_META[LANE_INDEX_BY_TYPE[selectedEvent.type]].label}
              </span>

              <label className="flex items-center gap-1">
                <span className="text-neutral-400">開始拍</span>
                <input
                  type="number"
                  min={0}
                  max={totalBeats - 0.25}
                  step={0.25}
                  value={Number(selectedEvent.startBeat.toFixed(2))}
                  onChange={(e) =>
                    updateBuiltinEvent(selectedEvent.id, {
                      startBeat: Number(e.target.value) || 0,
                    })
                  }
                  className="w-16 px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
                />
              </label>

              <label className="flex items-center gap-1">
                <span className="text-neutral-400">長さ(拍)</span>
                <input
                  type="number"
                  min={0.25}
                  max={totalBeats}
                  step={0.25}
                  value={Number(selectedEvent.durationBeats.toFixed(2))}
                  onChange={(e) =>
                    updateBuiltinEvent(selectedEvent.id, {
                      durationBeats: Number(e.target.value) || 1,
                    })
                  }
                  className="w-16 px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-center"
                />
              </label>

              <div className="flex items-center gap-1">
                {QUICK_BAR_LENGTHS.map((q) => (
                  <button
                    key={q.beats}
                    onClick={() =>
                      updateBuiltinEvent(selectedEvent.id, { durationBeats: q.beats })
                    }
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                      Math.abs(selectedEvent.durationBeats - q.beats) < 0.01
                        ? 'bg-violet-600 border-violet-500 text-white font-bold'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5">
                <span className="text-neutral-400">イベントVol</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={selectedEvent.volume}
                  onChange={(e) =>
                    updateBuiltinEvent(selectedEvent.id, {
                      volume: Number(e.target.value),
                    })
                  }
                  className="w-20 accent-violet-400"
                />
                <span className="font-mono text-[11px] text-neutral-300 w-9">
                  {Math.round(selectedEvent.volume * 100)}%
                </span>
              </label>

              <div className="ml-auto flex items-center gap-1.5">
                <button
                  onClick={handleDuplicateSelected}
                  className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px]"
                >
                  複製
                </button>
                <button
                  onClick={handleDeleteSelected}
                  className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300 border border-neutral-700 text-[11px]"
                >
                  削除
                </button>
              </div>
            </div>

            {/* Offbeat Hat 固有パラメータ行（音色4種＋Decay長さ） */}
            {selectedEvent.type === 'offbeat-hat' && (
              <div className="pt-1.5 border-t border-neutral-800/80 flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-neutral-400">ハイハット音色</span>
                  {HAT_PRESETS.map((hp) => {
                    const active =
                      (selectedEvent.params.hatPreset ?? '909-open') === hp.id;
                    return (
                      <button
                        key={hp.id}
                        type="button"
                        onClick={() =>
                          updateBuiltinEvent(selectedEvent.id, {
                            params: { hatPreset: hp.id },
                          })
                        }
                        title={hp.description}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                          active
                            ? 'bg-emerald-500 border-emerald-400 text-neutral-950 font-bold'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:border-neutral-500'
                        }`}
                      >
                        {hp.label}
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center gap-2">
                  <span className="text-neutral-400">長さ (Decay)</span>
                  <input
                    type="range"
                    min={0.4}
                    max={1.8}
                    step={0.05}
                    value={selectedEvent.params.hatDecay ?? 1.0}
                    onChange={(e) =>
                      updateBuiltinEvent(selectedEvent.id, {
                        params: { hatDecay: Number(e.target.value) },
                      })
                    }
                    className="w-24 accent-emerald-400"
                  />
                  <span className="font-mono text-emerald-300 w-9">
                    {(selectedEvent.params.hatDecay ?? 1.0).toFixed(2)}x
                  </span>
                </label>

                <span className="text-[11px] text-neutral-500 ml-auto">
                  {getHatPresetById(selectedEvent.params.hatPreset).description}
                </span>
              </div>
            )}

            {/* Supersaw Chords 固有パラメータ行 */}
            {selectedEvent.type === 'supersaw-chords' && (
              <div className="pt-1.5 border-t border-neutral-800/80 flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <span className="text-neutral-400">コード進行</span>
                  <select
                    value={selectedEvent.params.progressionId ?? 'frenchcore-minor'}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const preset = getChordProgressionById(nextId);
                      updateBuiltinEvent(selectedEvent.id, {
                        params: {
                          progressionId: nextId,
                          scale: preset.defaultScale,
                        },
                      });
                    }}
                    className="px-2 py-0.5 bg-neutral-900 border border-neutral-700 rounded text-neutral-100"
                  >
                    {CHORD_PROGRESSIONS.map((prog) => (
                      <option key={prog.id} value={prog.id}>
                        {prog.name} ({prog.romanLabel})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-1.5">
                  <span className="text-neutral-400">ルートキー</span>
                  <select
                    value={selectedEvent.params.keyRoot ?? 53}
                    onChange={(e) =>
                      updateBuiltinEvent(selectedEvent.id, {
                        params: { keyRoot: Number(e.target.value) },
                      })
                    }
                    className="px-2 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-neutral-100"
                  >
                    {KEY_ROOT_OPTIONS.map((midi) => (
                      <option key={midi} value={midi}>
                        {midiToNoteName(midi)} (MIDI {midi})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center gap-1">
                  <span className="text-neutral-400">スケール</span>
                  {(['major', 'minor'] as const).map((sc) => {
                    const active =
                      (selectedEvent.params.scale ??
                        getChordProgressionById(selectedEvent.params.progressionId)
                          .defaultScale) === sc;
                    return (
                      <button
                        key={sc}
                        onClick={() =>
                          updateBuiltinEvent(selectedEvent.id, {
                            params: { scale: sc },
                          })
                        }
                        className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                          active
                            ? 'bg-violet-600 border-violet-500 text-white font-bold'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-400 hover:text-neutral-200'
                        }`}
                      >
                        {sc === 'major' ? 'Major' : 'Minor'}
                      </button>
                    );
                  })}
                </div>

                {selectedChordsPreview && (
                  <div className="flex items-center gap-1.5 ml-auto font-mono text-[11px]">
                    <span className="text-neutral-500">構成コード:</span>
                    {selectedChordsPreview.map((ch, idx) => (
                      <React.Fragment key={idx}>
                        <span className="px-1.5 py-0.5 rounded bg-violet-950/70 border border-violet-700/70 text-violet-200 font-bold">
                          {ch.label}
                        </span>
                        {idx < 3 && <span className="text-neutral-600">→</span>}
                      </React.Fragment>
                    ))}
                    <span className="text-neutral-500 ml-1">
                      ({(selectedEvent.durationBeats / 4).toFixed(2)}拍/コード)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Snare Buildup 固有パラメータ行 */}
            {selectedEvent.type === 'snare-buildup' && (
              <div className="pt-1.5 border-t border-neutral-800/80 flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <span className="text-neutral-400">最大連打密度</span>
                  {([8, 16, 32] as const).map((div) => {
                    const active = (selectedEvent.params.maxDivision ?? 32) === div;
                    return (
                      <button
                        key={div}
                        onClick={() =>
                          updateBuiltinEvent(selectedEvent.id, {
                            params: { maxDivision: div },
                          })
                        }
                        className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                          active
                            ? 'bg-amber-500 border-amber-400 text-neutral-950 font-bold'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-400 hover:text-neutral-200'
                        }`}
                      >
                        {div}分
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center gap-2">
                  <span className="text-neutral-400">ピッチ上昇幅</span>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={selectedEvent.params.pitchRiseSemitones ?? 12}
                    onChange={(e) =>
                      updateBuiltinEvent(selectedEvent.id, {
                        params: { pitchRiseSemitones: Number(e.target.value) },
                      })
                    }
                    className="w-28 accent-amber-400"
                  />
                  <span className="font-mono text-amber-300 w-10">
                    +{selectedEvent.params.pitchRiseSemitones ?? 12}st
                  </span>
                </label>

                <span className="text-[11px] text-neutral-500 ml-auto">
                  前半8分 → 中盤16分 → 終盤32分へ自動加速＋HPFスイープ
                </span>
              </div>
            )}

            {(selectedEvent.type === 'riser-noise' ||
              selectedEvent.type === 'impact') && (
              <div className="pt-1.5 border-t border-neutral-800/80 text-[11px] text-neutral-400">
                {BUILTIN_PRESET_META[LANE_INDEX_BY_TYPE[selectedEvent.type]].description}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};