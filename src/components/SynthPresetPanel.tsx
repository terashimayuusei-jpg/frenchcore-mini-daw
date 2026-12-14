import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import {
  CHORD_PROGRESSION_PRESETS,
  CHORD_QUALITY_LABELS,
  CHORD_RHYTHM_PRESETS,
  DEFAULT_CHORD_PATTERN,
  NOTE_NAMES,
  formatChordName,
  getPresetChords,
  previewSingleChord,
  resolveChordConfig,
} from '../audio/SynthPresets';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type {
  BuiltinEvent,
  BuiltinEventType,
  ChordQuality,
  ChordStepState,
  CustomChordStep,
  HatPresetType,
  NoiseMode,
  SidechainCurve,
  SidechainMode,
  SnareMode,
  SnarePresetType,
} from '../types/project';

interface SynthPresetPanelProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onStatusMessage: (msg: string) => void;
}

interface LaneDef {
  type: BuiltinEventType;
  label: string;
  shortLabel: string;
  color: string;
  defaultDuration: number;
  defaultVolume: number;
}

const LANES: readonly LaneDef[] = [
  {
    type: 'riser-noise',
    label: 'Noise / Riser',
    shortLabel: 'Noise/Riser',
    color: '#22d3ee',
    defaultDuration: 16,
    defaultVolume: 0.85,
  },
  {
    type: 'impact',
    label: 'Impact',
    shortLabel: 'Impact',
    color: '#f97316',
    defaultDuration: 4,
    defaultVolume: 0.95,
  },
  {
    type: 'snare-buildup',
    label: 'Snare Buildup',
    shortLabel: 'Snare',
    color: '#facc15',
    defaultDuration: 16,
    defaultVolume: 0.85,
  },
  {
    type: 'offbeat-hat',
    label: 'Offbeat Hat',
    shortLabel: 'Hat',
    color: '#4ade80',
    defaultDuration: 16,
    defaultVolume: 0.75,
  },
  {
    type: 'supersaw-chords',
    label: 'Supersaw Chords',
    shortLabel: 'Chords',
    color: '#c084fc',
    defaultDuration: 16,
    defaultVolume: 0.85,
  },
];

const ROW_HEIGHT = 30;
const LEFT_TRACK_CTRL_WIDTH = 94;
const LANE_LIST_WIDTH = TIMELINE_HEADER_WIDTH - LEFT_TRACK_CTRL_WIDTH; // 154px
const CANVAS_HEIGHT = LANES.length * ROW_HEIGHT;
const RESIZE_HANDLE_PX = 8;

const CHORD_QUALITIES: readonly ChordQuality[] = [
  'maj',
  'min',
  'sus4',
  'sus2',
  'maj7',
  'min7',
  '5',
];

const HAT_PRESETS: readonly { id: HatPresetType; label: string }[] = [
  { id: '909-open', label: '909 Open' },
  { id: 'crisp-bright', label: 'Crisp Bright' },
  { id: 'trashy-fc', label: 'Trashy FC' },
  { id: 'tight-closed', label: 'Tight Closed' },
];

const SNARE_MODE_OPTIONS: readonly { id: SnareMode; label: string }[] = [
  { id: 'buildup', label: 'Buildup (加速)' },
  { id: 'backbeat', label: 'Backbeat (2・4拍)' },
  { id: 'offbeat', label: 'Offbeat (裏打ち)' },
  { id: 'quarter', label: 'Quarter (4分)' },
];

const SNARE_PRESETS: readonly { id: SnarePresetType; label: string }[] = [
  { id: '909-snare', label: '909 Snare' },
  { id: 'tight-edm', label: 'Tight EDM' },
  { id: 'clap-snare', label: 'Clap Snare' },
  { id: 'hard-fc', label: 'Hard FC' },
];

const NOISE_MODE_OPTIONS: readonly { id: NoiseMode; label: string }[] = [
  { id: 'riser', label: 'Riser (上昇)' },
  { id: 'steady', label: 'Drop Noise (定常)' },
  { id: 'downlifter', label: 'Downlifter (下降)' },
];

const NOISE_BAND_PRESETS: readonly {
  label: string;
  hp: number;
  lp: number;
  width: number;
}[] = [
  { label: 'Airy 4.5k+', hp: 4500, lp: 18000, width: 0.85 },
  { label: 'EDM 3.6k+', hp: 3600, lp: 16500, width: 0.75 },
  { label: 'Thick 2.0k+', hp: 2000, lp: 14500, width: 0.6 },
];

interface DragState {
  mode: 'move' | 'resize';
  eventId: string;
  originStartBeat: number;
  originDurationBeats: number;
  pointerStartBeat: number;
  previewStartBeat: number;
  previewDurationBeats: number;
  moved: boolean;
}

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
  const setBuiltinLaneDucking = useProjectStore((s) => s.setBuiltinLaneDucking);
  const updateBuiltinEvent = useProjectStore((s) => s.updateBuiltinEvent);
  const removeBuiltinEvent = useProjectStore((s) => s.removeBuiltinEvent);
  const duplicateBuiltinEvent = useProjectStore((s) => s.duplicateBuiltinEvent);

  const [gridStep, setGridStep] = useState<0.25 | 1 | 4>(1);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [cursorStyle, setCursorStyle] = useState<string>('default');
  const [renderTick, setRenderTick] = useState<number>(0);
  const [showSidechainBar, setShowSidechainBar] = useState<boolean>(false);

  // 16分グリッドのドラッグ塗り状態
  const [patternPaintValue, setPatternPaintValue] = useState<ChordStepState | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const totalBeats = project.totalBars * 4;
  const builtinTrack = project.builtinTrack;

  const laneIndexByType = useMemo(() => {
    const map = new Map<BuiltinEventType, number>();
    LANES.forEach((l, idx) => map.set(l.type, idx));
    return map;
  }, []);

  const laneByType = useMemo(
    () => new Map(LANES.map((l) => [l.type, l])),
    []
  );

  const selectedEvent = useMemo(
    () => builtinTrack.events.find((e) => e.id === selectedEventId) ?? null,
    [builtinTrack.events, selectedEventId]
  );

  const resolvedChord = useMemo(
    () =>
      selectedEvent?.type === 'supersaw-chords'
        ? resolveChordConfig(selectedEvent.params)
        : null,
    [selectedEvent]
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

  // ホイール操作（passive: false で preventDefault 警告を解消）
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const anchorX = e.clientX - rect.left;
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
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [pixelsPerBeat, scrollLeft, onZoomChange, onScrollLeftChange]);

  useEffect(() => {
    const onPointerUpGlobal = () => setPatternPaintValue(null);
    window.addEventListener('pointerup', onPointerUpGlobal);
    return () => window.removeEventListener('pointerup', onPointerUpGlobal);
  }, []);

  const handleQuickAdd = useCallback(
    (
      type: BuiltinEventType,
      beatOverride?: number,
      paramsOverride?: Partial<BuiltinEvent['params']>,
      volumeOverride?: number,
      labelOverride?: string
    ) => {
      const lane = laneByType.get(type);
      if (!lane) return;
      const rawBeat = beatOverride ?? Math.floor(audioEngine.getCurrentBeat());
      const startBeat = Math.max(
        0,
        Math.min(totalBeats - 1, Math.round(rawBeat * 4) / 4)
      );
      const durationBeats = Math.min(lane.defaultDuration, totalBeats - startBeat);

      const defaultParams: BuiltinEvent['params'] =
        type === 'riser-noise'
          ? {
              noiseMode: 'riser',
              noiseHighpassHz: 3600,
              noiseLowpassHz: 16500,
              noiseStereoWidth: 0.75,
            }
          : type === 'snare-buildup'
            ? {
                snareMode: 'buildup',
                snarePreset: '909-snare',
                snareDecay: 1.0,
                snarePitchSemitones: 0,
                maxDivision: 16,
                pitchRiseSemitones: 7,
              }
            : type === 'offbeat-hat'
              ? { hatPreset: '909-open', hatDecay: 1.0 }
              : type === 'supersaw-chords'
                ? {
                    keyRoot: 9, // A
                    scale: 'minor',
                    progressionId: 'anthem',
                    chordVoices: 5,
                    chordDetune: 18,
                    chordAttackMs: 8,
                    chordReleaseMs: 120,
                    chordCutoffHz: 9000,
                    chordBeatsPerStep: 4,
                    chordPattern: [...DEFAULT_CHORD_PATTERN],
                    customChords: getPresetChords('anthem', 'minor'),
                  }
                : {};

      const newEv: BuiltinEvent = {
        id: crypto.randomUUID(),
        type,
        startBeat,
        durationBeats: Math.max(0.25, durationBeats),
        volume: volumeOverride ?? lane.defaultVolume,
        params: { ...defaultParams, ...(paramsOverride ?? {}) },
      };
      addBuiltinEvent(newEv);
      setSelectedEventId(newEv.id);
      onStatusMessage(
        `${labelOverride ?? lane.label} を ${startBeat} 拍目に追加しました（下部で詳細編集できます）。`
      );
    },
    [laneByType, totalBeats, addBuiltinEvent, onStatusMessage]
  );

  const handleDeleteSelected = useCallback(() => {
    if (!selectedEvent) return;
    removeBuiltinEvent(selectedEvent.id);
    setSelectedEventId(null);
    onStatusMessage('内蔵シンセ/FXイベントを削除しました。');
  }, [selectedEvent, removeBuiltinEvent, onStatusMessage]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedEvent) return;
    const newId = duplicateBuiltinEvent(selectedEvent.id);
    if (newId) {
      setSelectedEventId(newId);
      onStatusMessage('イベントを複製しました。');
    }
  }, [selectedEvent, duplicateBuiltinEvent, onStatusMessage]);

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

  // --- Supersaw Chords 編集ヘルパー ---
  const patchChordParams = useCallback(
    (patch: Partial<BuiltinEvent['params']>) => {
      if (!selectedEvent || selectedEvent.type !== 'supersaw-chords') return;
      updateBuiltinEvent(selectedEvent.id, { params: patch });
    },
    [selectedEvent, updateBuiltinEvent]
  );

  const handleSetPatternStep = useCallback(
    (idx: number, nextVal: ChordStepState) => {
      if (!selectedEvent || !resolvedChord) return;
      const nextPattern = [...resolvedChord.pattern];
      nextPattern[idx] = nextVal;
      patchChordParams({ chordPattern: nextPattern });
    },
    [selectedEvent, resolvedChord, patchChordParams]
  );

  const handleCyclePatternStep = (
    idx: number,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (!resolvedChord) return;
    if (e.button === 2) {
      e.preventDefault();
      handleSetPatternStep(idx, 0);
      setPatternPaintValue(0);
      return;
    }
    if (e.button !== 0) return;
    const curr = resolvedChord.pattern[idx];
    const next: ChordStepState = curr === 0 ? 1 : curr === 1 ? 2 : 0;
    handleSetPatternStep(idx, next);
    setPatternPaintValue(next);
  };

  const handleUpdateChordSlot = (
    slotIdx: number,
    patch: Partial<CustomChordStep>,
    shouldPreview = false
  ) => {
    if (!selectedEvent || !resolvedChord) return;
    const nextChords = resolvedChord.chords.map((c, i) =>
      i === slotIdx ? { ...c, ...patch } : c
    );
    patchChordParams({ customChords: nextChords });
    if (shouldPreview) {
      const updated = nextChords[slotIdx];
      previewSingleChord(
        audioEngine.getContext(),
        updated,
        { ...selectedEvent.params, customChords: nextChords },
        selectedEvent.volume * builtinTrack.volume
      );
    }
  };

  const handleAddChordSlot = () => {
    if (!resolvedChord || resolvedChord.chords.length >= 8) return;
    const last = resolvedChord.chords[resolvedChord.chords.length - 1] ?? {
      rootOffset: 0,
      quality: resolvedChord.scale === 'minor' ? 'min' : 'maj',
      octaveShift: 0,
    };
    patchChordParams({
      customChords: [...resolvedChord.chords, { ...last }],
    });
  };

  const handleRemoveChordSlot = (slotIdx: number) => {
    if (!resolvedChord || resolvedChord.chords.length <= 1) return;
    patchChordParams({
      customChords: resolvedChord.chords.filter((_, i) => i !== slotIdx),
    });
  };

  const handleApplyProgressionPreset = (
    progressionId: string,
    scaleOverride?: 'minor' | 'major'
  ) => {
    if (!resolvedChord) return;
    const nextScale = scaleOverride ?? resolvedChord.scale;
    patchChordParams({
      progressionId,
      scale: nextScale,
      customChords: getPresetChords(progressionId, nextScale),
    });
  };

  // --- ベースCanvas描画 ---
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(CANVAS_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0a0a0c';
    ctx.fillRect(0, 0, viewportWidth, CANVAS_HEIGHT);

    const visibleStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visibleEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    // レーン背景
    for (let i = 0; i < LANES.length; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#111115' : '#0d0d11';
      ctx.fillRect(0, i * ROW_HEIGHT, viewportWidth, ROW_HEIGHT);
    }

    // 交互小節シェーディング
    const startBar = Math.floor(visibleStartBeat / 4);
    const endBar = Math.ceil(visibleEndBeat / 4);
    for (let bar = startBar; bar <= endBar; bar++) {
      if (bar % 2 === 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.018)';
        ctx.fillRect(beatToX(bar * 4), 0, 4 * pixelsPerBeat, CANVAS_HEIGHT);
      }
    }

    // ループ範囲
    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.06)';
      ctx.fillRect(lx1, 0, lx2 - lx1, CANVAS_HEIGHT);
    }

    // 縦グリッド線
    for (let beat = visibleStartBeat; beat <= visibleEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_HEIGHT);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 横区切り線
    for (let i = 1; i < LANES.length; i++) {
      const y = i * ROW_HEIGHT + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(viewportWidth, y);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // イベントブロック描画
    const drag = dragRef.current;
    for (const ev of builtinTrack.events) {
      const rowIdx = laneIndexByType.get(ev.type);
      const lane = laneByType.get(ev.type);
      if (rowIdx === undefined || !lane) continue;

      const startB = drag && drag.eventId === ev.id ? drag.previewStartBeat : ev.startBeat;
      const durB =
        drag && drag.eventId === ev.id ? drag.previewDurationBeats : ev.durationBeats;

      const x = beatToX(startB);
      const w = Math.max(10, durB * pixelsPerBeat);
      if (x + w < 0 || x > viewportWidth) continue;

      const y = rowIdx * ROW_HEIGHT + 3;
      const h = ROW_HEIGHT - 6;
      const isMuted = builtinTrack.muted || Boolean(builtinTrack.laneMuted?.[ev.type]);
      const isSelected = ev.id === selectedEventId;
      const noiseMode = ev.type === 'riser-noise' ? (ev.params.noiseMode ?? 'riser') : null;
      const baseColor =
        noiseMode === 'steady'
          ? '#e2e8f0'
          : noiseMode === 'downlifter'
            ? '#38bdf8'
            : lane.color;
      const color = isMuted ? '#71717a' : baseColor;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.clip();

      ctx.fillStyle = `${color}30`;
      ctx.fillRect(x, y, w, h);

      // Supersaw Chords の場合はコード区切り＆16分リズムバーをミニ表示
      if (ev.type === 'supersaw-chords') {
        const cfg = resolveChordConfig(ev.params);
        const totalSteps = Math.ceil(durB * 4);
        const stepW = pixelsPerBeat * 0.25;
        if (stepW >= 2.5) {
          for (let s = 0; s < totalSteps; s++) {
            const st = cfg.pattern[s % 16];
            if (st === 0) continue;
            const sx = x + s * stepW;
            ctx.fillStyle = st === 1 ? `${color}88` : `${color}44`;
            ctx.fillRect(sx, y + h - 6, Math.max(1.5, stepW - (st === 1 ? 1 : 0)), 5);
          }
        }
        const blockCount = Math.ceil(durB / cfg.beatsPerStep);
        ctx.fillStyle = '#fafafa';
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        for (let bIdx = 0; bIdx < blockCount; bIdx++) {
          const bx = x + bIdx * cfg.beatsPerStep * pixelsPerBeat;
          if (bIdx > 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.22)';
            ctx.fillRect(bx, y, 1, h);
          }
          const chordObj = cfg.chords[bIdx % cfg.chords.length];
          if (chordObj) {
            ctx.fillStyle = '#fafafa';
            ctx.fillText(
              formatChordName(cfg.keyRoot, chordObj),
              bx + 4,
              y + 13
            );
          }
        }
      } else {
        // ノイズの形状ミニカーブ表示
        if (ev.type === 'riser-noise') {
          ctx.beginPath();
          if (noiseMode === 'steady') {
            ctx.moveTo(x, y + h * 0.45);
            ctx.lineTo(x + w, y + h * 0.45);
          } else if (noiseMode === 'downlifter') {
            ctx.moveTo(x, y + 4);
            ctx.lineTo(x + w, y + h - 3);
          } else {
            ctx.moveTo(x, y + h - 3);
            ctx.lineTo(x + w, y + 4);
          }
          ctx.strokeStyle = `${color}88`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        ctx.fillStyle = '#fafafa';
        ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
        let label = lane.shortLabel;
        if (ev.type === 'riser-noise') {
          if (noiseMode === 'steady') {
            const hpKhz = ((ev.params.noiseHighpassHz ?? 3600) / 1000).toFixed(1);
            label = `Drop Noise (${hpKhz}k+)`;
          } else if (noiseMode === 'downlifter') {
            label = 'Downlifter';
          } else {
            label = 'Riser';
          }
        } else if (ev.type === 'offbeat-hat') {
          label = `Hat (${ev.params.hatPreset ?? '909-open'})`;
        } else if (ev.type === 'snare-buildup') {
          const sMode = ev.params.snareMode ?? 'buildup';
          if (sMode === 'offbeat') {
            label = `Snare 裏打ち (${ev.params.snarePreset ?? '909-snare'})`;
          } else if (sMode === 'backbeat') {
            label = `Snare 2&4 (${ev.params.snarePreset ?? '909-snare'})`;
          } else if (sMode === 'quarter') {
            label = `Snare 4分 (${ev.params.snarePreset ?? '909-snare'})`;
          } else {
            label = `Snare Roll 1/${ev.params.maxDivision ?? 16}`;
          }
        }
        ctx.fillText(label, x + 5, y + 15);
      }

      // 右端リサイズハンドル強調
      ctx.fillStyle = `${color}aa`;
      ctx.fillRect(x + w - 3, y, 3, h);
      ctx.restore();

      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 4);
      ctx.strokeStyle = isSelected ? '#ffffff' : `${color}cc`;
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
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
    laneIndexByType,
    laneByType,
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
    canvas.height = Math.floor(CANVAS_HEIGHT * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, CANVAS_HEIGHT);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, CANVAS_HEIGHT);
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
    const rowIdx = Math.floor(y / ROW_HEIGHT);
    return { x, y, beat, rowIdx };
  };

  const hitTestEvent = (
    x: number,
    rowIdx: number
  ): { ev: BuiltinEvent; edge: 'body' | 'resize' } | null => {
    if (rowIdx < 0 || rowIdx >= LANES.length) return null;
    const laneType = LANES[rowIdx].type;
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    for (let i = builtinTrack.events.length - 1; i >= 0; i--) {
      const ev = builtinTrack.events[i];
      if (ev.type !== laneType) continue;
      const x1 = beatToX(ev.startBeat);
      const x2 = x1 + Math.max(10, ev.durationBeats * pixelsPerBeat);
      if (x >= x1 && x <= x2) {
        const isResize = x >= x2 - RESIZE_HANDLE_PX;
        return { ev, edge: isResize ? 'resize' : 'body' };
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 中クリックドラッグ または Shift+左ドラッグでタイムラインを左右移動
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      panRef.current = { startClientX: e.clientX, originScrollLeft: scrollLeft };
      setCursorStyle('grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const { x, beat, rowIdx } = getPointerCoords(e);
    if (rowIdx < 0 || rowIdx >= LANES.length) return;

    if (e.button === 2) {
      const hit = hitTestEvent(x, rowIdx);
      if (hit) {
        e.preventDefault();
        removeBuiltinEvent(hit.ev.id);
        if (selectedEventId === hit.ev.id) setSelectedEventId(null);
      }
      return;
    }

    if (e.button !== 0) return;
    const hit = hitTestEvent(x, rowIdx);

    if (hit) {
      setSelectedEventId(hit.ev.id);
      dragRef.current = {
        mode: hit.edge === 'resize' ? 'resize' : 'move',
        eventId: hit.ev.id,
        originStartBeat: hit.ev.startBeat,
        originDurationBeats: hit.ev.durationBeats,
        pointerStartBeat: beat,
        previewStartBeat: hit.ev.startBeat,
        previewDurationBeats: hit.ev.durationBeats,
        moved: false,
      };
      setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    setSelectedEventId(null);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, beat, rowIdx } = getPointerCoords(e);
    if (rowIdx < 0 || rowIdx >= LANES.length) return;
    if (hitTestEvent(x, rowIdx)) return;
    const snapped = snapBeat(Math.floor(beat / gridStep) * gridStep, gridStep, e.altKey);
    handleQuickAdd(LANES[rowIdx].type, snapped);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 中クリックドラッグ または Shift+左ドラッグでタイムラインを左右移動
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      panRef.current = { startClientX: e.clientX, originScrollLeft: scrollLeft };
      setCursorStyle('grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const { x, beat, rowIdx } = getPointerCoords(e);
    const drag = dragRef.current;

    if (!drag) {
      const hit = hitTestEvent(x, rowIdx);
      if (!hit) setCursorStyle('default');
      else setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grab');
      return;
    }

    const delta = beat - drag.pointerStartBeat;
    if (drag.mode === 'move') {
      const nextStart = Math.max(
        0,
        Math.min(
          totalBeats - drag.originDurationBeats,
          snapBeat(drag.originStartBeat + delta, gridStep, e.altKey)
        )
      );
      if (Math.abs(nextStart - drag.previewStartBeat) > 0.001) {
        drag.moved = true;
        drag.previewStartBeat = nextStart;
        setRenderTick((t) => t + 1);
      }
    } else {
      const rawEnd = drag.originStartBeat + drag.originDurationBeats + delta;
      const snappedEnd = Math.min(
        totalBeats,
        Math.max(
          drag.originStartBeat + 0.25,
          snapBeat(rawEnd, gridStep, e.altKey)
        )
      );
      const nextDur = Math.max(0.25, snappedEnd - drag.originStartBeat);
      if (Math.abs(nextDur - drag.previewDurationBeats) > 0.001) {
        drag.moved = true;
        drag.previewDurationBeats = nextDur;
        setRenderTick((t) => t + 1);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      panRef.current = null;
      setCursorStyle('default');
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setCursorStyle('default');

    if (drag.moved) {
      updateBuiltinEvent(drag.eventId, {
        startBeat: drag.previewStartBeat,
        durationBeats: drag.previewDurationBeats,
      });
      setRenderTick((t) => t + 1);
    }
  };

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 上部バー：クイック配置ボタン群＆グリッド設定 */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold text-purple-300 mr-1">Builtin Synth / FX</span>
          {LANES.map((lane) => (
            <button
              key={lane.type}
              type="button"
              onClick={() => handleQuickAdd(lane.type)}
              style={{ borderColor: `${lane.color}88` }}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border text-[11px] font-semibold text-neutral-100 flex items-center gap-1.5 transition-colors"
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: lane.color }}
              />
              + {lane.type === 'riser-noise' ? 'Riser' : lane.shortLabel}
            </button>
          ))}

          {/* 裏打ちスネアのワンクリック配置 */}
          <button
            type="button"
            onClick={() =>
              handleQuickAdd(
                'snare-buildup',
                undefined,
                {
                  snareMode: 'offbeat',
                  snarePreset: 'hard-fc',
                  snareDecay: 1.0,
                  snarePitchSemitones: 0,
                },
                0.85,
                'Snare (裏打ち)'
              )
            }
            className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-yellow-400/60 text-[11px] font-semibold text-yellow-100 flex items-center gap-1.5 transition-colors"
            title="一定テンポの裏拍で鳴るスネアを追加"
          >
            <span className="w-2 h-2 rounded-full bg-yellow-400" />
            + 裏打ちSnare
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSidechainBar((v) => !v)}
            className={`px-2 py-0.5 rounded border text-[10px] font-bold transition-colors ${
              showSidechainBar
                ? 'bg-pink-500 text-neutral-950 border-pink-400'
                : 'bg-neutral-800 hover:bg-neutral-700 text-pink-300 border-pink-500/50'
            }`}
            title="レーン別のサイドチェイン詳細設定を開閉"
          >
            SC詳細
          </button>

          <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <button
              type="button"
              onClick={() => onScrollLeftChange(0)}
              className="px-1.5 py-0.5 rounded text-[10px] text-neutral-300 hover:bg-neutral-800"
              title="1小節目（先頭）に戻る"
            >
              |◀
            </button>
            <button
              type="button"
              onClick={() => onScrollLeftChange(Math.max(0, scrollLeft - 16 * pixelsPerBeat))}
              className="px-1.5 py-0.5 rounded text-[10px] text-neutral-300 hover:bg-neutral-800"
              title="4小節左へ移動"
            >
              ◀
            </button>
            <button
              type="button"
              onClick={() =>
                onScrollLeftChange(
                  Math.min(
                    Math.max(0, totalBeats * pixelsPerBeat - viewportWidth * 0.5),
                    scrollLeft + 16 * pixelsPerBeat
                  )
                )
              }
              className="px-1.5 py-0.5 rounded text-[10px] text-neutral-300 hover:bg-neutral-800"
              title="4小節右へ移動"
            >
              ▶
            </button>
          </div>
          <span className="text-[10px] text-neutral-400 hidden lg:inline">
            ダブルクリック追加 / ドラッグ移動・右端伸縮 / 右クリック削除
          </span>
          <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <span className="text-[10px] text-neutral-500 px-1.5">スナップ</span>
            {(
              [
                { val: 0.25, label: '1/4拍' },
                { val: 1, label: '1拍' },
                { val: 4, label: '1小節' },
              ] as const
            ).map((g) => (
              <button
                key={g.val}
                type="button"
                onClick={() => setGridStep(g.val)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                  gridStep === g.val
                    ? 'bg-purple-500 text-neutral-950 font-bold'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* メイン領域：左ヘッダー(248px) + 右タイムラインCanvas */}
      <div className="flex select-none">
        {/* トラック共通コントロール (94px) */}
        <div
          style={{ width: LEFT_TRACK_CTRL_WIDTH, height: CANVAS_HEIGHT }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 px-2 py-2 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-bold text-purple-300">Synth/FX</span>
            <button
              type="button"
              onClick={() => updateBuiltinTrack({ muted: !builtinTrack.muted })}
              title="Builtinトラック全体をミュート"
              className={`w-4 h-4 text-[9px] rounded font-bold ${
                builtinTrack.muted
                  ? 'bg-red-600 text-white'
                  : 'bg-neutral-800 text-neutral-400'
              }`}
            >
              M
            </button>
          </div>

          <div className="space-y-1.5 text-[9px] text-neutral-400">
            <label className="block">
              <div className="flex justify-between">
                <span>Vol</span>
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
                className="w-full accent-purple-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between items-center">
                <span>SC Rel</span>
                <button
                  type="button"
                  onClick={() =>
                    updateBuiltinTrack({
                      duckingMode:
                        (builtinTrack.duckingMode ?? 'kick') === 'kick'
                          ? '4on4'
                          : 'kick',
                    })
                  }
                  className="px-1 rounded bg-neutral-800 hover:bg-neutral-700 text-[8px] font-bold text-pink-300"
                  title="サイドチェインのトリガー切替（Kick連動 / 4つ打ち）"
                >
                  {(builtinTrack.duckingMode ?? 'kick') === 'kick' ? 'Kick' : '4on4'}
                </button>
              </div>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={builtinTrack.duckingReleaseRatio ?? 0.58}
                onChange={(e) =>
                  updateBuiltinTrack({ duckingReleaseRatio: Number(e.target.value) })
                }
                className="w-full accent-pink-500"
              />
            </label>
          </div>
        </div>

        {/* サブレーン別ヘッダー (154px) */}
        <div
          style={{ width: LANE_LIST_WIDTH, height: CANVAS_HEIGHT }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 flex flex-col"
        >
          {LANES.map((lane, idx) => {
            const laneVol = builtinTrack.laneVolumes?.[lane.type] ?? 1.0;
            const isLaneMuted = Boolean(builtinTrack.laneMuted?.[lane.type]);
            const defaultDuck =
              lane.type === 'supersaw-chords' || lane.type === 'riser-noise'
                ? builtinTrack.duckingAmount
                : 0;
            const laneDuck = builtinTrack.laneDucking?.[lane.type] ?? defaultDuck;
            return (
              <div
                key={lane.type}
                style={{ height: ROW_HEIGHT }}
                className={`px-1 flex items-center gap-1 text-[10px] ${
                  idx > 0 ? 'border-t border-neutral-800/80' : ''
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: lane.color }}
                />
                <span className="flex-1 min-w-0 truncate font-medium text-neutral-200">
                  {lane.shortLabel}
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={laneVol}
                  onChange={(e) =>
                    setBuiltinLaneVolume(lane.type, Number(e.target.value))
                  }
                  title={`${lane.label} 音量 (${Math.round(laneVol * 100)}%)`}
                  className="w-9 shrink-0 accent-purple-400"
                />
                <button
                  type="button"
                  onClick={() =>
                    setBuiltinLaneDucking(lane.type, laneDuck > 0.01 ? 0 : 0.8)
                  }
                  title={`${lane.label} サイドチェイン (${Math.round(laneDuck * 100)}%) クリックでON/OFF`}
                  className={`px-1 h-4 shrink-0 text-[8px] rounded font-bold ${
                    laneDuck > 0.01
                      ? 'bg-pink-500 text-neutral-950'
                      : 'bg-neutral-800 text-neutral-500 hover:text-neutral-200'
                  }`}
                >
                  SC
                </button>
                <button
                  type="button"
                  onClick={() => toggleBuiltinLaneMute(lane.type)}
                  className={`w-4 h-4 shrink-0 text-[9px] rounded font-bold ${
                    isLaneMuted
                      ? 'bg-red-600 text-white'
                      : 'bg-neutral-800 text-neutral-400'
                  }`}
                >
                  M
                </button>
              </div>
            );
          })}
        </div>

        {/* タイムライン同期 2層Canvas */}
        <div
          ref={viewportRef}
          style={{ height: CANVAS_HEIGHT }}
          className="relative flex-1 min-w-0 overflow-hidden bg-neutral-950"
        >
          <canvas
            ref={baseCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            onContextMenu={(e) => e.preventDefault()}
            style={{
              width: viewportWidth,
              height: CANVAS_HEIGHT,
              cursor: cursorStyle,
              touchAction: 'none',
            }}
            className="block"
          />
          <canvas
            ref={playheadCanvasRef}
            style={{ width: viewportWidth, height: CANVAS_HEIGHT }}
            className="pointer-events-none absolute inset-0 block"
          />
        </div>
      </div>

      {/* レーン別サイドチェイン詳細設定バー */}
      {showSidechainBar && (
        <div className="px-3 py-2 bg-neutral-950 border-t border-pink-500/30 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-pink-300">Builtin Sidechain設定</span>

            <div className="flex items-center gap-1">
              <span className="text-neutral-400">トリガー</span>
              <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-800 rounded p-0.5">
                {(
                  [
                    { id: 'kick', label: 'Kick連動' },
                    { id: '4on4', label: '4つ打ち常時' },
                  ] as { id: SidechainMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateBuiltinTrack({ duckingMode: m.id })}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      (builtinTrack.duckingMode ?? 'kick') === m.id
                        ? 'bg-pink-500 text-neutral-950'
                        : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1">
              <span className="text-neutral-400">カーブ</span>
              <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-800 rounded p-0.5">
                {(
                  [
                    { id: 'linear', label: 'Linear' },
                    { id: 'smooth', label: 'Smooth' },
                    { id: 'punch', label: 'Punch' },
                  ] as { id: SidechainCurve; label: string }[]
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => updateBuiltinTrack({ duckingCurve: c.id })}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      (builtinTrack.duckingCurve ?? 'smooth') === c.id
                        ? 'bg-pink-500 text-neutral-950'
                        : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-1.5">
              <span className="text-neutral-400">戻り長さ</span>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={builtinTrack.duckingReleaseRatio ?? 0.58}
                onChange={(e) =>
                  updateBuiltinTrack({ duckingReleaseRatio: Number(e.target.value) })
                }
                className="w-20 accent-pink-500"
              />
              <span className="font-mono text-pink-200 w-10">
                {Math.round((builtinTrack.duckingReleaseRatio ?? 0.58) * 100)}%
              </span>
            </label>

            <button
              type="button"
              onClick={() => {
                updateBuiltinTrack({
                  duckingMode: 'kick',
                  duckingCurve: 'punch',
                  duckingReleaseRatio: 0.6,
                  laneDucking: {
                    'riser-noise': 0.8,
                    impact: 0,
                    'snare-buildup': 0,
                    'offbeat-hat': 0,
                    'supersaw-chords': 0.85,
                  },
                });
                onStatusMessage('EDM推奨サイドチェイン（Chords 85% / Noise 80% / 他 0%）を適用しました。');
              }}
              className="ml-auto px-2 py-0.5 rounded bg-pink-600/25 hover:bg-pink-600/40 border border-pink-500/60 text-pink-200 text-[10px] font-bold"
            >
              EDM推奨プリセット
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
            {LANES.map((lane) => {
              const defaultDuck =
                lane.type === 'supersaw-chords' || lane.type === 'riser-noise'
                  ? builtinTrack.duckingAmount
                  : 0;
              const laneDuck = builtinTrack.laneDucking?.[lane.type] ?? defaultDuck;
              return (
                <label
                  key={lane.type}
                  className="bg-neutral-900 border border-neutral-800 rounded px-2 py-1 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="flex items-center gap-1 font-medium text-neutral-200">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: lane.color }}
                      />
                      {lane.shortLabel}
                    </span>
                    <span className="font-mono text-pink-300">
                      {Math.round(laneDuck * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={laneDuck}
                    onChange={(e) =>
                      setBuiltinLaneDucking(lane.type, Number(e.target.value))
                    }
                    className="w-full accent-pink-500"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* 下部インスペクター：選択イベント詳細編集 */}
      <div className="px-3 py-2.5 bg-neutral-950/90 border-t border-neutral-800 text-xs">
        {!selectedEvent ? (
          <div className="text-[11px] text-neutral-500 flex items-center justify-between">
            <span>
              上のイベントをクリックして選択すると詳細編集できます（Noise/Riser は Riser・定常Drop Noise・Downlifter を切替可能）。
            </span>
            <span className="font-mono text-[10px] hidden sm:inline">
              空マスをダブルクリックで即配置
            </span>
          </div>
        ) : (
          <div className="space-y-2.5">
            {/* 共通パラメータ行 */}
            <div className="flex flex-wrap items-center gap-3">
              <span
                style={{
                  backgroundColor:
                    selectedEvent.type === 'riser-noise' &&
                    selectedEvent.params.noiseMode === 'steady'
                      ? '#e2e8f0'
                      : (laneByType.get(selectedEvent.type)?.color ?? '#a855f7'),
                }}
                className="px-2 py-0.5 rounded font-bold text-[11px] text-neutral-950"
              >
                {selectedEvent.type === 'riser-noise' &&
                selectedEvent.params.noiseMode === 'steady'
                  ? 'Drop Noise (定常)'
                  : selectedEvent.type === 'riser-noise' &&
                      selectedEvent.params.noiseMode === 'downlifter'
                    ? 'Downlifter'
                    : laneByType.get(selectedEvent.type)?.label}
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

              <label className="flex items-center gap-1.5">
                <span className="text-neutral-400">音量</span>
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
                  className="w-20 accent-purple-400"
                />
                <span className="font-mono text-[11px] text-neutral-300 w-9">
                  {Math.round(selectedEvent.volume * 100)}%
                </span>
              </label>

              {/* Offbeat Hat 専用 */}
              {selectedEvent.type === 'offbeat-hat' && (
                <>
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">音色</span>
                    <select
                      value={selectedEvent.params.hatPreset ?? '909-open'}
                      onChange={(e) =>
                        updateBuiltinEvent(selectedEvent.id, {
                          params: { hatPreset: e.target.value as HatPresetType },
                        })
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded"
                    >
                      {HAT_PRESETS.map((hp) => (
                        <option key={hp.id} value={hp.id}>
                          {hp.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-1.5">
                    <span className="text-neutral-400">余韻</span>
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
                      className="w-20 accent-green-400"
                    />
                    <span className="font-mono text-green-300">
                      {(selectedEvent.params.hatDecay ?? 1.0).toFixed(2)}x
                    </span>
                  </label>
                </>
              )}

              <div className="ml-auto flex items-center gap-1.5">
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

            {/* --- Noise / Riser 専用エディター --- */}
            {selectedEvent.type === 'riser-noise' && (() => {
              const mode: NoiseMode = selectedEvent.params.noiseMode ?? 'riser';
              const hp = selectedEvent.params.noiseHighpassHz ?? 3600;
              const lp = selectedEvent.params.noiseLowpassHz ?? 16500;
              const width = selectedEvent.params.noiseStereoWidth ?? 0.75;

              return (
                <div className="pt-2 border-t border-neutral-800 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px]">
                  <div className="flex items-center gap-1">
                    <span className="text-neutral-400">モード</span>
                    <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-800 rounded p-0.5">
                      {NOISE_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: { noiseMode: opt.id },
                            })
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                            mode === opt.id
                              ? opt.id === 'steady'
                                ? 'bg-slate-200 text-neutral-950'
                                : 'bg-cyan-400 text-neutral-950'
                              : 'text-neutral-400 hover:text-neutral-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(mode === 'steady' || mode === 'downlifter') && (
                    <>
                      <label className="flex items-center gap-1.5">
                        <span className="text-neutral-400">Highpass</span>
                        <input
                          type="range"
                          min={400}
                          max={10000}
                          step={100}
                          value={hp}
                          onChange={(e) =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: { noiseHighpassHz: Number(e.target.value) },
                            })
                          }
                          className="w-24 accent-cyan-400"
                        />
                        <span className="font-mono text-cyan-200 w-12">
                          {(hp / 1000).toFixed(1)}kHz
                        </span>
                      </label>

                      <label className="flex items-center gap-1.5">
                        <span className="text-neutral-400">Lowpass</span>
                        <input
                          type="range"
                          min={4000}
                          max={20000}
                          step={200}
                          value={lp}
                          onChange={(e) =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: { noiseLowpassHz: Number(e.target.value) },
                            })
                          }
                          className="w-20 accent-sky-400"
                        />
                        <span className="font-mono text-sky-200 w-12">
                          {(lp / 1000).toFixed(1)}kHz
                        </span>
                      </label>

                      <label className="flex items-center gap-1.5">
                        <span className="text-neutral-400">Stereo</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={width}
                          onChange={(e) =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: { noiseStereoWidth: Number(e.target.value) },
                            })
                          }
                          className="w-16 accent-slate-300"
                        />
                        <span className="font-mono text-neutral-300 w-8">
                          {Math.round(width * 100)}%
                        </span>
                      </label>

                      {mode === 'steady' && (
                        <div className="flex items-center gap-1">
                          {NOISE_BAND_PRESETS.map((bp) => (
                            <button
                              key={bp.label}
                              type="button"
                              onClick={() =>
                                updateBuiltinEvent(selectedEvent.id, {
                                  params: {
                                    noiseHighpassHz: bp.hp,
                                    noiseLowpassHz: bp.lp,
                                    noiseStereoWidth: bp.width,
                                  },
                                })
                              }
                              className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[10px] text-slate-200"
                            >
                              {bp.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* --- Snare 専用エディター --- */}
            {selectedEvent.type === 'snare-buildup' && (() => {
              const sMode: SnareMode = selectedEvent.params.snareMode ?? 'buildup';
              const sPreset: SnarePresetType =
                selectedEvent.params.snarePreset ?? '909-snare';
              const sDecay = selectedEvent.params.snareDecay ?? 1.0;
              const sPitch = selectedEvent.params.snarePitchSemitones ?? 0;

              return (
                <div className="pt-2 border-t border-neutral-800 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px]">
                  <div className="flex items-center gap-1">
                    <span className="text-neutral-400">リズム</span>
                    <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-800 rounded p-0.5">
                      {SNARE_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: { snareMode: opt.id },
                            })
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                            sMode === opt.id
                              ? 'bg-yellow-400 text-neutral-950'
                              : 'text-neutral-400 hover:text-neutral-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">音色</span>
                    <select
                      value={sPreset}
                      onChange={(e) =>
                        updateBuiltinEvent(selectedEvent.id, {
                          params: {
                            snarePreset: e.target.value as SnarePresetType,
                          },
                        })
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded"
                    >
                      {SNARE_PRESETS.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-1.5">
                    <span className="text-neutral-400">余韻</span>
                    <input
                      type="range"
                      min={0.4}
                      max={1.8}
                      step={0.05}
                      value={sDecay}
                      onChange={(e) =>
                        updateBuiltinEvent(selectedEvent.id, {
                          params: { snareDecay: Number(e.target.value) },
                        })
                      }
                      className="w-20 accent-yellow-400"
                    />
                    <span className="font-mono text-yellow-300 w-9">
                      {sDecay.toFixed(2)}x
                    </span>
                  </label>

                  {sMode === 'buildup' ? (
                    <>
                      <label className="flex items-center gap-1">
                        <span className="text-neutral-400">最大分割</span>
                        <select
                          value={selectedEvent.params.maxDivision ?? 16}
                          onChange={(e) =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: {
                                maxDivision: Number(e.target.value) as 8 | 16 | 32,
                              },
                            })
                          }
                          className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono"
                        >
                          <option value={8}>1/8</option>
                          <option value={16}>1/16</option>
                          <option value={32}>1/32</option>
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5">
                        <span className="text-neutral-400">ピッチ上昇</span>
                        <input
                          type="range"
                          min={0}
                          max={16}
                          step={1}
                          value={selectedEvent.params.pitchRiseSemitones ?? 7}
                          onChange={(e) =>
                            updateBuiltinEvent(selectedEvent.id, {
                              params: {
                                pitchRiseSemitones: Number(e.target.value),
                              },
                            })
                          }
                          className="w-20 accent-yellow-400"
                        />
                        <span className="font-mono text-yellow-300">
                          +{selectedEvent.params.pitchRiseSemitones ?? 7}st
                        </span>
                      </label>
                    </>
                  ) : (
                    <label className="flex items-center gap-1.5">
                      <span className="text-neutral-400">ピッチ</span>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={1}
                        value={sPitch}
                        onChange={(e) =>
                          updateBuiltinEvent(selectedEvent.id, {
                            params: {
                              snarePitchSemitones: Number(e.target.value),
                            },
                          })
                        }
                        className="w-20 accent-yellow-400"
                      />
                      <span className="font-mono text-yellow-300 w-9">
                        {sPitch > 0 ? `+${sPitch}` : sPitch}st
                      </span>
                    </label>
                  )}
                </div>
              );
            })()}

            {/* --- Step C: Supersaw Chords 強化エディター --- */}
            {selectedEvent.type === 'supersaw-chords' && resolvedChord && (
              <div className="pt-2.5 border-t border-neutral-800 space-y-3">
                {/* 1段目：キー・プリセット・レイヤー数・立ち上がり／余韻・明るさ */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-neutral-400">Key</span>
                    <select
                      value={resolvedChord.keyRoot}
                      onChange={(e) =>
                        patchChordParams({ keyRoot: Number(e.target.value) })
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono font-bold text-purple-200"
                    >
                      {NOTE_NAMES.map((n, idx) => (
                        <option key={n} value={idx}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <select
                      value={resolvedChord.scale}
                      onChange={(e) =>
                        handleApplyProgressionPreset(
                          resolvedChord.progressionId,
                          e.target.value as 'minor' | 'major'
                        )
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded"
                    >
                      <option value="minor">Minor</option>
                      <option value="major">Major</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">進行プリセット</span>
                    <select
                      value={resolvedChord.progressionId}
                      onChange={(e) =>
                        handleApplyProgressionPreset(e.target.value)
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded text-[11px]"
                    >
                      {CHORD_PROGRESSION_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">切替間隔</span>
                    <select
                      value={resolvedChord.beatsPerStep}
                      onChange={(e) =>
                        patchChordParams({
                          chordBeatsPerStep: Number(e.target.value) as 2 | 4 | 8,
                        })
                      }
                      className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono"
                    >
                      <option value={2}>2拍ごと</option>
                      <option value={4}>4拍 (1小節)</option>
                      <option value={8}>8拍 (2小節)</option>
                    </select>
                  </label>

                  {/* レイヤー数 (1〜7) */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-neutral-400">レイヤー数</span>
                    <div className="flex items-center gap-0.5 bg-neutral-900 border border-neutral-800 rounded p-0.5">
                      {[1, 3, 5, 7].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => patchChordParams({ chordVoices: v })}
                          className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                            resolvedChord.voices === v
                              ? 'bg-purple-500 text-neutral-950 font-bold'
                              : 'text-neutral-400 hover:text-neutral-100'
                          }`}
                        >
                          {v}x
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* デチューン */}
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">広がり</span>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      step={1}
                      value={resolvedChord.detune}
                      onChange={(e) =>
                        patchChordParams({ chordDetune: Number(e.target.value) })
                      }
                      className="w-16 accent-purple-400"
                    />
                    <span className="font-mono text-[10px] text-neutral-300 w-7">
                      {resolvedChord.detune}ct
                    </span>
                  </label>

                  {/* 立ち上がり (Attack) */}
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">立ち上がり</span>
                    <input
                      type="range"
                      min={2}
                      max={300}
                      step={2}
                      value={resolvedChord.attackMs}
                      onChange={(e) =>
                        patchChordParams({ chordAttackMs: Number(e.target.value) })
                      }
                      className="w-20 accent-cyan-400"
                    />
                    <span className="font-mono text-[10px] text-cyan-300 w-10">
                      {resolvedChord.attackMs}ms
                    </span>
                  </label>

                  {/* 余韻 (Release) */}
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">余韻</span>
                    <input
                      type="range"
                      min={15}
                      max={600}
                      step={5}
                      value={resolvedChord.releaseMs}
                      onChange={(e) =>
                        patchChordParams({ chordReleaseMs: Number(e.target.value) })
                      }
                      className="w-20 accent-pink-400"
                    />
                    <span className="font-mono text-[10px] text-pink-300 w-10">
                      {resolvedChord.releaseMs}ms
                    </span>
                  </label>

                  {/* 明るさ (LPF Cutoff) */}
                  <label className="flex items-center gap-1">
                    <span className="text-neutral-400">明るさ</span>
                    <input
                      type="range"
                      min={800}
                      max={16000}
                      step={200}
                      value={resolvedChord.cutoffHz}
                      onChange={(e) =>
                        patchChordParams({ chordCutoffHz: Number(e.target.value) })
                      }
                      className="w-16 accent-amber-400"
                    />
                    <span className="font-mono text-[10px] text-amber-300 w-10">
                      {(resolvedChord.cutoffHz / 1000).toFixed(1)}k
                    </span>
                  </label>
                </div>

                {/* 2段目：カスタムコード進行エディター */}
                <div className="bg-neutral-900/70 border border-neutral-800 rounded-lg p-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-purple-200">
                      コード進行編集（{resolvedChord.chords.length}コード・各
                      {resolvedChord.beatsPerStep}拍）
                    </span>
                    <button
                      type="button"
                      disabled={resolvedChord.chords.length >= 8}
                      onClick={handleAddChordSlot}
                      className="px-2 py-0.5 rounded bg-purple-600/30 hover:bg-purple-600/50 disabled:opacity-40 border border-purple-500/60 text-purple-200 text-[10px] font-bold"
                    >
                      + コード追加（最大8）
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {resolvedChord.chords.map((chord, idx) => {
                      const chordLabel = formatChordName(resolvedChord.keyRoot, chord);
                      return (
                        <div
                          key={idx}
                          className="bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1.5 flex items-center gap-1.5"
                        >
                          <span className="font-mono text-[10px] text-neutral-500">
                            #{idx + 1}
                          </span>

                          {/* 単体試聴 */}
                          <button
                            type="button"
                            onClick={() =>
                              previewSingleChord(
                                audioEngine.getContext(),
                                chord,
                                selectedEvent.params,
                                selectedEvent.volume * builtinTrack.volume
                              )
                            }
                            title={`${chordLabel} を現在のSupersaw設定で試聴`}
                            className="w-5 h-5 rounded bg-purple-600/30 hover:bg-purple-500 text-purple-200 hover:text-neutral-950 text-[10px] flex items-center justify-center font-bold"
                          >
                            ▶
                          </button>

                          {/* ルート音選択（キー基準の相対半音） */}
                          <select
                            value={chord.rootOffset}
                            onChange={(e) =>
                              handleUpdateChordSlot(
                                idx,
                                { rootOffset: Number(e.target.value) },
                                true
                              )
                            }
                            className="px-1 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono font-bold text-[11px] text-white"
                          >
                            {Array.from({ length: 12 }, (_, semi) => {
                              const noteIdx = (resolvedChord.keyRoot + semi) % 12;
                              return (
                                <option key={semi} value={semi}>
                                  {NOTE_NAMES[noteIdx]}
                                  {semi === 0 ? ' (Root)' : ` (+${semi})`}
                                </option>
                              );
                            })}
                          </select>

                          {/* コード種類 */}
                          <select
                            value={chord.quality}
                            onChange={(e) =>
                              handleUpdateChordSlot(
                                idx,
                                { quality: e.target.value as ChordQuality },
                                true
                              )
                            }
                            className="px-1 py-0.5 bg-neutral-900 border border-neutral-700 rounded font-mono text-[11px] text-purple-200"
                          >
                            {CHORD_QUALITIES.map((q) => (
                              <option key={q} value={q}>
                                {CHORD_QUALITY_LABELS[q] || 'maj'}
                              </option>
                            ))}
                          </select>

                          {/* オクターブ上下 */}
                          <button
                            type="button"
                            onClick={() => {
                              const currOct = chord.octaveShift ?? 0;
                              const nextOct = currOct === 0 ? 1 : currOct === 1 ? -1 : 0;
                              handleUpdateChordSlot(idx, { octaveShift: nextOct }, true);
                            }}
                            title="オクターブ切替 (0 / +1 / -1)"
                            className={`px-1 py-0.5 rounded font-mono text-[10px] border ${
                              (chord.octaveShift ?? 0) !== 0
                                ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                                : 'bg-neutral-900 border-neutral-700 text-neutral-400'
                            }`}
                          >
                            {(chord.octaveShift ?? 0) > 0
                              ? '+1oct'
                              : (chord.octaveShift ?? 0) < 0
                                ? '-1oct'
                                : '0oct'}
                          </button>

                          {resolvedChord.chords.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveChordSlot(idx)}
                              title="このコードを削除"
                              className="text-neutral-500 hover:text-red-400 text-xs px-0.5 leading-none"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 3段目：16分リズムグリッドエディター */}
                <div className="bg-neutral-900/70 border border-neutral-800 rounded-lg p-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-purple-200">
                        16分リズムグリッド（1小節ループ）
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        左クリック: 休符 → 発音(●) → 伸ばし(─) ／ ドラッグ塗り可 ／ 右クリック: 休符
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {CHORD_RHYTHM_PRESETS.map((rp) => (
                        <button
                          key={rp.id}
                          type="button"
                          onClick={() =>
                            patchChordParams({ chordPattern: [...rp.pattern] })
                          }
                          className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-purple-600/40 border border-neutral-700 hover:border-purple-400 text-[10px] text-neutral-200 transition-colors"
                        >
                          {rp.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 16ステップマス（4拍×4分割） */}
                  <div className="grid grid-cols-16 gap-1">
                    {resolvedChord.pattern.map((st, idx) => {
                      const isBeatHead = idx % 4 === 0;
                      const beatNum = Math.floor(idx / 4) + 1;
                      const subNum = (idx % 4) + 1;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onPointerDown={(e) => handleCyclePatternStep(idx, e)}
                          onPointerEnter={() => {
                            if (patternPaintValue !== null) {
                              handleSetPatternStep(idx, patternPaintValue);
                            }
                          }}
                          onContextMenu={(e) => e.preventDefault()}
                          title={`拍 ${beatNum}.${subNum} — ${
                            st === 1 ? '発音 (HIT)' : st === 2 ? '伸ばし (TIE)' : '休符 (OFF)'
                          }`}
                          className={`h-8 rounded text-[10px] font-mono font-bold transition-colors flex flex-col items-center justify-center border select-none ${
                            isBeatHead ? 'ring-1 ring-white/15' : ''
                          } ${
                            st === 1
                              ? 'bg-purple-500 border-purple-300 text-neutral-950'
                              : st === 2
                                ? 'bg-purple-600/40 border-purple-500/70 text-purple-100'
                                : isBeatHead
                                  ? 'bg-neutral-900 border-neutral-700 text-neutral-500 hover:border-neutral-500'
                                  : 'bg-neutral-950 border-neutral-800 text-neutral-600 hover:border-neutral-600'
                          }`}
                        >
                          <span className="leading-none">
                            {st === 1 ? '●' : st === 2 ? '─' : '·'}
                          </span>
                          <span className="text-[8px] opacity-75 mt-0.5">
                            {isBeatHead ? `${beatNum}` : `.${subNum}`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};