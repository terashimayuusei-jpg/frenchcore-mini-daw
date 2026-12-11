import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import {
  LEAD_PRESETS,
  previewLeadNote,
  resolveLeadTrack,
} from '../audio/LeadSynthEngine';
import {
  CHORD_QUALITY_INTERVALS,
  NOTE_NAMES,
  resolveChordConfig,
} from '../audio/SynthPresets';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type {
  LeadDelayDivision,
  LeadDriveMode,
  LeadNote,
  LeadWaveform,
} from '../types/project';

interface LeadSynthPanelProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onStatusMessage: (msg: string) => void;
}

const MIN_MIDI = 36; // C2
const MAX_MIDI = 96; // C7
const TOTAL_KEYS = MAX_MIDI - MIN_MIDI + 1; // 61 keys
const KEY_ROW_HEIGHT = 16;
const TOTAL_PIANO_HEIGHT = TOTAL_KEYS * KEY_ROW_HEIGHT;
const KEYBOARD_WIDTH = 52;
const LEFT_CTRL_WIDTH = TIMELINE_HEADER_WIDTH - KEYBOARD_WIDTH; // 196px
const RESIZE_HANDLE_PX = 8;

const BLACK_KEY_OFFSETS = new Set([1, 3, 6, 8, 10]);
const MINOR_SCALE_INTERVALS = new Set([0, 2, 3, 5, 7, 8, 10]);
const MAJOR_SCALE_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);

const GRID_OPTIONS: readonly { label: string; beats: number }[] = [
  { label: '1/4', beats: 1 },
  { label: '1/8', beats: 0.5 },
  { label: '1/16', beats: 0.25 },
  { label: '1/32', beats: 0.125 },
  { label: '1/8T', beats: 1 / 3 },
  { label: '1/16T', beats: 1 / 6 },
];

type SynthTab = 'osc' | 'filter' | 'fx';
type ViewHeightMode = 'compact' | 'normal' | 'tall';

const VIEW_HEIGHTS: Record<ViewHeightMode, number> = {
  compact: 150,
  normal: 272,
  tall: 432,
};

interface ChordGhostSpan {
  startBeat: number;
  endBeat: number;
  rootPitchClass: number;
  pitchClasses: Set<number>;
}

interface DragState {
  mode: 'move' | 'resize' | 'draw';
  noteId: string;
  originStartBeat: number;
  originDurationBeats: number;
  originMidi: number;
  pointerStartBeat: number;
  previewStartBeat: number;
  previewDurationBeats: number;
  previewMidi: number;
  moved: boolean;
}

function midiToName(midi: number): string {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const oct = Math.floor(midi / 12) - 1;
  return `${name}${oct}`;
}

function snapBeat(beat: number, grid: number, bypass: boolean): number {
  if (bypass || grid <= 0) return Math.max(0, Math.round(beat * 1000) / 1000);
  return Math.max(0, Math.round((Math.round(beat / grid) * grid) * 1000) / 1000);
}

export const LeadSynthPanel: React.FC<LeadSynthPanelProps> = ({
  pixelsPerBeat,
  scrollLeft,
  onScrollLeftChange,
  onZoomChange,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateLeadTrack = useProjectStore((s) => s.updateLeadTrack);
  const updateLeadParams = useProjectStore((s) => s.updateLeadParams);
  const applyLeadPreset = useProjectStore((s) => s.applyLeadPreset);
  const addLeadNote = useProjectStore((s) => s.addLeadNote);
  const updateLeadNote = useProjectStore((s) => s.updateLeadNote);
  const removeLeadNote = useProjectStore((s) => s.removeLeadNote);
  const clearLeadNotes = useProjectStore((s) => s.clearLeadNotes);

  const leadTrack = useMemo(
    () => resolveLeadTrack(project.leadTrack),
    [project.leadTrack]
  );
  const params = leadTrack.params;
  const totalBeats = project.totalBars * 4;

  const [gridBeats, setGridBeats] = useState<number>(0.25);
  const [defaultNoteLength, setDefaultNoteLength] = useState<number>(0.5);
  const [scaleSnap, setScaleSnap] = useState<boolean>(false);
  const [showGhostChords, setShowGhostChords] = useState<boolean>(true);
  const [viewHeightMode, setViewHeightMode] = useState<ViewHeightMode>('normal');
  const [showSynthEditor, setShowSynthEditor] = useState<boolean>(true);
  const [synthTab, setSynthTab] = useState<SynthTab>('osc');

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  // 初期スクロール位置：C4〜C6 (MIDI 60〜84) が見やすい中央付近
  const [pitchScrollTop, setPitchScrollTop] = useState<number>(
    (MAX_MIDI - 82) * KEY_ROW_HEIGHT
  );
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');
  const [activeKeyMidi, setActiveKeyMidi] = useState<number | null>(null);
  const [renderTick, setRenderTick] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const viewportHeight = VIEW_HEIGHTS[viewHeightMode];
  const maxPitchScroll = Math.max(0, TOTAL_PIANO_HEIGHT - viewportHeight);

  const clampedPitchScroll = Math.max(0, Math.min(maxPitchScroll, pitchScrollTop));

  const selectedNote = useMemo(
    () => leadTrack.notes.find((n) => n.id === selectedNoteId) ?? null,
    [leadTrack.notes, selectedNoteId]
  );

  const activePreset = useMemo(
    () => LEAD_PRESETS.find((p) => p.id === params.presetId) ?? null,
    [params.presetId]
  );

  // スケール内判定
  const isMidiInScale = useCallback(
    (midi: number) => {
      const interval = (((midi - leadTrack.keyRoot) % 12) + 12) % 12;
      return leadTrack.scale === 'minor'
        ? MINOR_SCALE_INTERVALS.has(interval)
        : MAJOR_SCALE_INTERVALS.has(interval);
    },
    [leadTrack.keyRoot, leadTrack.scale]
  );

  const snapMidiToScale = useCallback(
    (midi: number) => {
      const clamped = Math.max(MIN_MIDI, Math.min(MAX_MIDI, midi));
      if (!scaleSnap || isMidiInScale(clamped)) return clamped;
      for (let d = 1; d <= 2; d++) {
        if (clamped + d <= MAX_MIDI && isMidiInScale(clamped + d)) return clamped + d;
        if (clamped - d >= MIN_MIDI && isMidiInScale(clamped - d)) return clamped - d;
      }
      return clamped;
    },
    [scaleSnap, isMidiInScale]
  );

  // Supersaw Chords トラックからゴーストコード区間を自動計算
  const ghostChordSpans = useMemo<ChordGhostSpan[]>(() => {
    if (!showGhostChords) return [];
    const spans: ChordGhostSpan[] = [];
    for (const ev of project.builtinTrack.events) {
      if (ev.type !== 'supersaw-chords') continue;
      const cfg = resolveChordConfig(ev.params);
      if (cfg.chords.length === 0) continue;
      const blockCount = Math.ceil(ev.durationBeats / cfg.beatsPerStep);
      for (let b = 0; b < blockCount; b++) {
        const sBeat = ev.startBeat + b * cfg.beatsPerStep;
        const eBeat = Math.min(ev.startBeat + ev.durationBeats, sBeat + cfg.beatsPerStep);
        const chord = cfg.chords[b % cfg.chords.length];
        const rootPc = (cfg.keyRoot + chord.rootOffset) % 12;
        const intervals =
          CHORD_QUALITY_INTERVALS[chord.quality] ?? CHORD_QUALITY_INTERVALS.min;
        const pcs = new Set<number>(intervals.map((iv) => (rootPc + iv) % 12));
        spans.push({
          startBeat: sBeat,
          endBeat: eBeat,
          rootPitchClass: rootPc,
          pitchClasses: pcs,
        });
      }
    }
    return spans;
  }, [project.builtinTrack.events, showGhostChords]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(220, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // キーボードショートカット（Deleteで削除、上下で半音/オクターブ移動）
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
      if (!selectedNote) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeLeadNote(selectedNote.id);
        setSelectedNoteId(null);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const step = e.shiftKey ? 12 : 1;
        const delta = e.key === 'ArrowUp' ? step : -step;
        const nextMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, selectedNote.midi + delta));
        if (nextMidi !== selectedNote.midi) {
          updateLeadNote(selectedNote.id, { midi: nextMidi });
          previewLeadNote(
            audioEngine.getContext(),
            nextMidi,
            params,
            leadTrack.volume,
            0.18
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNote, removeLeadNote, updateLeadNote, params, leadTrack.volume]);

  const handlePlayKeyPreview = useCallback(
    (midi: number) => {
      setActiveKeyMidi(midi);
      previewLeadNote(audioEngine.getContext(), midi, params, leadTrack.volume, 0.25);
      window.setTimeout(() => {
        setActiveKeyMidi((curr) => (curr === midi ? null : curr));
      }, 220);
    },
    [params, leadTrack.volume]
  );

  // --- ピアノロールベースCanvas描画 ---
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(viewportHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#09090d';
    ctx.fillRect(0, 0, viewportWidth, viewportHeight);

    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const midiToY = (midi: number) =>
      (MAX_MIDI - midi) * KEY_ROW_HEIGHT - clampedPitchScroll;

    const topMidi = Math.min(
      MAX_MIDI,
      MAX_MIDI - Math.floor(clampedPitchScroll / KEY_ROW_HEIGHT)
    );
    const bottomMidi = Math.max(
      MIN_MIDI,
      MAX_MIDI - Math.ceil((clampedPitchScroll + viewportHeight) / KEY_ROW_HEIGHT)
    );

    // 1. 横レーン背景（白鍵/黒鍵・スケールガイド・ルート音ライン）
    for (let midi = topMidi; midi >= bottomMidi; midi--) {
      const y = midiToY(midi);
      const pc = midi % 12;
      const isBlack = BLACK_KEY_OFFSETS.has(pc);
      const inScale = isMidiInScale(midi);
      const isRoot = pc === leadTrack.keyRoot;

      if (isRoot) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.09)';
      } else if (isBlack) {
        ctx.fillStyle = inScale ? '#0f1017' : '#0a0a0f';
      } else {
        ctx.fillStyle = inScale ? '#151722' : '#101016';
      }
      ctx.fillRect(0, y, viewportWidth, KEY_ROW_HEIGHT);

      // オクターブ区切り (C) を少し強調
      ctx.beginPath();
      ctx.moveTo(0, y + KEY_ROW_HEIGHT - 0.5);
      ctx.lineTo(viewportWidth, y + KEY_ROW_HEIGHT - 0.5);
      ctx.strokeStyle =
        pc === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 2. Chords ゴーストノート描画（背景にコード構成音を表示）
    if (ghostChordSpans.length > 0) {
      for (const span of ghostChordSpans) {
        const x1 = beatToX(span.startBeat);
        const x2 = beatToX(span.endBeat);
        if (x2 < 0 || x1 > viewportWidth) continue;
        const drawX = Math.max(0, x1);
        const drawW = Math.min(viewportWidth, x2) - drawX;
        if (drawW <= 0) continue;

        for (let midi = topMidi; midi >= bottomMidi; midi--) {
          const pc = midi % 12;
          if (!span.pitchClasses.has(pc)) continue;
          const y = midiToY(midi);
          ctx.fillStyle =
            pc === span.rootPitchClass
              ? 'rgba(192, 132, 252, 0.22)'
              : 'rgba(192, 132, 252, 0.11)';
          ctx.fillRect(drawX, y + 1, drawW, KEY_ROW_HEIGHT - 2);
        }
      }
    }

    // 3. ループ範囲シェーディング
    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.05)';
      ctx.fillRect(lx1, 0, lx2 - lx1, viewportHeight);
    }

    // 4. 縦グリッド線（小節・拍・サブグリッド）
    const visStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );

    const subPx = gridBeats * pixelsPerBeat;
    if (subPx >= 6) {
      const startIdx = Math.floor(visStartBeat / gridBeats);
      const endIdx = Math.ceil(visEndBeat / gridBeats);
      for (let i = startIdx; i <= endIdx; i++) {
        const b = i * gridBeats;
        const x = Math.round(beatToX(b)) + 0.5;
        if (x < -1 || x > viewportWidth + 1) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, viewportHeight);
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    for (let beat = visStartBeat; beat <= visEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, viewportHeight);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 5. ノート描画
    const drag = dragRef.current;
    const accent = activePreset?.color ?? '#38bdf8';

    for (const note of leadTrack.notes) {
      const isDraggingThis = drag && drag.noteId === note.id;
      const startB = isDraggingThis ? drag.previewStartBeat : note.startBeat;
      const durB = isDraggingThis ? drag.previewDurationBeats : note.durationBeats;
      const midi = isDraggingThis ? drag.previewMidi : note.midi;

      const x = beatToX(startB);
      const w = Math.max(8, durB * pixelsPerBeat);
      const y = midiToY(midi) + 1;
      const h = KEY_ROW_HEIGHT - 2;

      if (x + w < 0 || x > viewportWidth || y + h < 0 || y > viewportHeight) continue;

      const isSelected = note.id === selectedNoteId;
      const alpha = 0.55 + note.velocity * 0.45;

      ctx.save();
      ctx.globalAlpha = leadTrack.muted ? 0.35 : alpha;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 3);
      ctx.fillStyle = note.slide ? '#f59e0b' : accent;
      ctx.fill();

      // ベロシティ強調の明るい上端ライン
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), 2);

      // スライドマーク（右上がり斜線）
      if (note.slide && w >= 12) {
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 4, y + h - 3);
        ctx.lineTo(x + 11, y + 3);
        ctx.stroke();
      }

      // 音名ラベル（幅に余裕がある場合）
      if (w >= 26) {
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(
          midiToName(midi),
          x + (note.slide ? 14 : 4),
          y + h - 3
        );
      }

      // 右端リサイズハンドル
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(x + w - 3, y + 1, 2, h - 2);
      ctx.restore();

      if (isSelected) {
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 3);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
  }, [
    viewportWidth,
    viewportHeight,
    pixelsPerBeat,
    scrollLeft,
    clampedPitchScroll,
    totalBeats,
    gridBeats,
    leadTrack.notes,
    leadTrack.muted,
    leadTrack.keyRoot,
    leadTrack.scale,
    project.loopEnabled,
    project.loopStartBeat,
    project.loopEndBeat,
    ghostChordSpans,
    selectedNoteId,
    activePreset,
    isMidiInScale,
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
    canvas.height = Math.floor(viewportHeight * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, viewportHeight);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, viewportHeight);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, viewportHeight, pixelsPerBeat, scrollLeft]);

  // --- ポインター座標変換＆ヒットテスト ---
  const getPointerInfo = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = baseCanvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));
    const rawMidi = MAX_MIDI - Math.floor((y + clampedPitchScroll) / KEY_ROW_HEIGHT);
    const midi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, rawMidi));
    return { x, y, beat, midi };
  };

  const hitTestNote = (
    x: number,
    y: number
  ): { note: LeadNote; edge: 'body' | 'resize' } | null => {
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const midiToY = (m: number) => (MAX_MIDI - m) * KEY_ROW_HEIGHT - clampedPitchScroll;

    for (let i = leadTrack.notes.length - 1; i >= 0; i--) {
      const n = leadTrack.notes[i];
      const x1 = beatToX(n.startBeat);
      const x2 = x1 + Math.max(8, n.durationBeats * pixelsPerBeat);
      const y1 = midiToY(n.midi);
      const y2 = y1 + KEY_ROW_HEIGHT;
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) {
        return { note: n, edge: x >= x2 - RESIZE_HANDLE_PX ? 'resize' : 'body' };
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, beat, midi } = getPointerInfo(e);
    const hit = hitTestNote(x, y);

    // 右クリックでノート即削除
    if (e.button === 2) {
      e.preventDefault();
      if (hit) {
        removeLeadNote(hit.note.id);
        if (selectedNoteId === hit.note.id) setSelectedNoteId(null);
      }
      return;
    }

    if (e.button !== 0) return;

    if (hit) {
      setSelectedNoteId(hit.note.id);
      setDefaultNoteLength(hit.note.durationBeats);
      handlePlayKeyPreview(hit.note.midi);

      dragRef.current = {
        mode: hit.edge === 'resize' ? 'resize' : 'move',
        noteId: hit.note.id,
        originStartBeat: hit.note.startBeat,
        originDurationBeats: hit.note.durationBeats,
        originMidi: hit.note.midi,
        pointerStartBeat: beat,
        previewStartBeat: hit.note.startBeat,
        previewDurationBeats: hit.note.durationBeats,
        previewMidi: hit.note.midi,
        moved: false,
      };
      setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // 空き領域の左クリック：即ノート配置 → そのままドラッグで長さ調整可能
    const snappedMidi = snapMidiToScale(midi);
    const snappedStart = e.altKey
      ? Math.max(0, Math.round(beat * 100) / 100)
      : Math.max(0, Math.floor(beat / gridBeats) * gridBeats);
    const roundedStart = Math.round(snappedStart * 1000) / 1000;
    const initDur = Math.max(gridBeats, Math.min(defaultNoteLength, totalBeats - roundedStart));

    const newNote: LeadNote = {
      id: crypto.randomUUID(),
      midi: snappedMidi,
      startBeat: roundedStart,
      durationBeats: Math.round(initDur * 1000) / 1000,
      velocity: 0.9,
      slide: false,
    };

    addLeadNote(newNote);
    setSelectedNoteId(newNote.id);
    handlePlayKeyPreview(snappedMidi);

    dragRef.current = {
      mode: 'draw',
      noteId: newNote.id,
      originStartBeat: newNote.startBeat,
      originDurationBeats: newNote.durationBeats,
      originMidi: newNote.midi,
      pointerStartBeat: beat,
      previewStartBeat: newNote.startBeat,
      previewDurationBeats: newNote.durationBeats,
      previewMidi: newNote.midi,
      moved: false,
    };
    setCursorStyle('ew-resize');
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getPointerInfo(e);
    const hit = hitTestNote(x, y);
    if (!hit) return;
    const nextSlide = !hit.note.slide;
    updateLeadNote(hit.note.id, { slide: nextSlide });
    onStatusMessage(
      `${midiToName(hit.note.midi)} のスライドを ${nextSlide ? 'ON' : 'OFF'} にしました。`
    );
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, beat, midi } = getPointerInfo(e);
    const drag = dragRef.current;

    if (!drag) {
      const hit = hitTestNote(x, y);
      if (!hit) setCursorStyle('crosshair');
      else setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grab');
      return;
    }

    if (drag.mode === 'move') {
      const deltaBeat = beat - drag.pointerStartBeat;
      const nextStart = Math.max(
        0,
        Math.min(
          totalBeats - drag.originDurationBeats,
          snapBeat(drag.originStartBeat + deltaBeat, gridBeats, e.altKey)
        )
      );
      const nextMidi = snapMidiToScale(midi);
      if (nextMidi !== drag.previewMidi) {
        handlePlayKeyPreview(nextMidi);
      }
      if (
        Math.abs(nextStart - drag.previewStartBeat) > 0.001 ||
        nextMidi !== drag.previewMidi
      ) {
        drag.moved = true;
        drag.previewStartBeat = nextStart;
        drag.previewMidi = nextMidi;
        setRenderTick((t) => t + 1);
      }
    } else if (drag.mode === 'resize' || drag.mode === 'draw') {
      const targetEnd =
        drag.mode === 'draw'
          ? Math.max(drag.originStartBeat + gridBeats, snapBeat(beat, gridBeats, e.altKey))
          : Math.max(
              drag.originStartBeat + 0.125,
              snapBeat(
                drag.originStartBeat + drag.originDurationBeats + (beat - drag.pointerStartBeat),
                gridBeats,
                e.altKey
              )
            );
      const nextDur = Math.min(totalBeats - drag.originStartBeat, targetEnd - drag.originStartBeat);
      const nextMidi = drag.mode === 'draw' ? snapMidiToScale(midi) : drag.previewMidi;

      if (drag.mode === 'draw' && nextMidi !== drag.previewMidi) {
        handlePlayKeyPreview(nextMidi);
      }

      if (
        Math.abs(nextDur - drag.previewDurationBeats) > 0.001 ||
        nextMidi !== drag.previewMidi
      ) {
        drag.moved = true;
        drag.previewDurationBeats = Math.round(nextDur * 1000) / 1000;
        drag.previewMidi = nextMidi;
        setRenderTick((t) => t + 1);
      }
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
      updateLeadNote(drag.noteId, {
        startBeat: drag.previewStartBeat,
        durationBeats: drag.previewDurationBeats,
        midi: drag.previewMidi,
      });
      setDefaultNoteLength(drag.previewDurationBeats);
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
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      onScrollLeftChange(scrollLeft + delta);
      return;
    }
    // 通常ホイールはピアノロールの縦スクロール（音程移動）
    e.preventDefault();
    setPitchScrollTop((prev) =>
      Math.max(0, Math.min(maxPitchScroll, prev + e.deltaY * 0.65))
    );
  };

  // 表示範囲の鍵盤リスト（左鍵盤レーン描画用）
  const visibleKeys = useMemo(() => {
    const arr: number[] = [];
    for (let m = MAX_MIDI; m >= MIN_MIDI; m--) {
      arr.push(m);
    }
    return arr;
  }, []);

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 上部ツールバー：プリセット即切替＆ピアノロール設定 */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-sky-300">Lead Synth</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 font-mono">
              {leadTrack.notes.length} notes
            </span>

            {/* Key / Scale ガイド */}
            <div className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded px-1.5 py-0.5">
              <span className="text-[10px] text-neutral-500">Scale</span>
              <select
                value={leadTrack.keyRoot}
                onChange={(e) =>
                  updateLeadTrack({ keyRoot: Number(e.target.value) })
                }
                className="bg-transparent text-sky-300 font-mono font-bold text-[11px] focus:outline-none"
              >
                {NOTE_NAMES.map((n, idx) => (
                  <option key={n} value={idx} className="bg-neutral-900">
                    {n}
                  </option>
                ))}
              </select>
              <select
                value={leadTrack.scale}
                onChange={(e) =>
                  updateLeadTrack({
                    scale: e.target.value as 'minor' | 'major',
                  })
                }
                className="bg-transparent text-neutral-200 text-[11px] focus:outline-none"
              >
                <option value="minor" className="bg-neutral-900">
                  Minor
                </option>
                <option value="major" className="bg-neutral-900">
                  Major
                </option>
              </select>
              <button
                type="button"
                onClick={() => setScaleSnap((s) => !s)}
                title="スケール外の音に入らないよう自動スナップ"
                className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  scaleSnap
                    ? 'bg-sky-500 text-neutral-950'
                    : 'bg-neutral-800 text-neutral-400 hover:text-neutral-200'
                }`}
              >
                Snap
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGhostChords((g) => !g)}
              title="Supersaw Chords の構成音をピアノロール背景に表示"
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                showGhostChords
                  ? 'bg-purple-500/20 border-purple-500/60 text-purple-200'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-400'
              }`}
            >
              Chordsゴースト: {showGhostChords ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* グリッド解像度 */}
            <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
              <span className="text-[10px] text-neutral-500 px-1">Grid</span>
              {GRID_OPTIONS.map((g) => (
                <button
                  key={g.label}
                  type="button"
                  onClick={() => {
                    setGridBeats(g.beats);
                    setDefaultNoteLength(g.beats);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                    Math.abs(gridBeats - g.beats) < 0.001
                      ? 'bg-sky-500 text-neutral-950 font-bold'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {/* 高さ切替 */}
            <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
              {(
                [
                  { id: 'compact', label: '小' },
                  { id: 'normal', label: '中' },
                  { id: 'tall', label: '大' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewHeightMode(m.id)}
                  className={`px-1.5 py-0.5 rounded text-[10px] ${
                    viewHeightMode === m.id
                      ? 'bg-neutral-700 text-white font-bold'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowSynthEditor((v) => !v)}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[10px] text-sky-200 font-semibold"
            >
              音作り {showSynthEditor ? '▲' : '▼'}
            </button>

            {leadTrack.notes.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Lead Synth のノートをすべて削除しますか？')) {
                    clearLeadNotes();
                    setSelectedNoteId(null);
                  }
                }}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300 border border-neutral-700 text-[10px]"
              >
                全消去
              </button>
            )}
          </div>
        </div>

        {/* プリセットワンクリックバー */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-neutral-500 mr-0.5">Presets:</span>
          {LEAD_PRESETS.map((preset) => {
            const isActive = params.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  applyLeadPreset(preset.params);
                  previewLeadNote(
                    audioEngine.getContext(),
                    60 + leadTrack.keyRoot,
                    preset.params,
                    leadTrack.volume,
                    0.3
                  );
                  onStatusMessage(`Lead音色を「${preset.name}」に切り替えました。`);
                }}
                style={{
                  borderColor: isActive ? preset.color : undefined,
                  backgroundColor: isActive ? `${preset.color}28` : undefined,
                }}
                className={`px-2 py-0.5 rounded border text-[11px] font-semibold flex items-center gap-1.5 transition-colors ${
                  isActive
                    ? 'text-white'
                    : 'bg-neutral-950 border-neutral-800 text-neutral-300 hover:border-neutral-600'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: preset.color }}
                />
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* メイン領域：左ヘッダー(196px) + 鍵盤(52px) = 248px + 右ピアノロールCanvas */}
      <div className="flex select-none">
        {/* 左トラックコントロール (196px) */}
        <div
          style={{ width: LEFT_CTRL_WIDTH, height: viewportHeight }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 p-2.5 flex flex-col justify-between overflow-y-auto"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-sky-300 truncate">
                {activePreset?.name ?? 'Custom Lead'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateLeadTrack({ muted: !leadTrack.muted })}
                  className={`w-5 h-5 rounded text-[10px] font-bold ${
                    leadTrack.muted
                      ? 'bg-red-600 text-white'
                      : 'bg-neutral-800 text-neutral-400'
                  }`}
                >
                  M
                </button>
                <button
                  type="button"
                  onClick={() => updateLeadTrack({ solo: !leadTrack.solo })}
                  className={`w-5 h-5 rounded text-[10px] font-bold ${
                    leadTrack.solo
                      ? 'bg-amber-400 text-neutral-950'
                      : 'bg-neutral-800 text-neutral-400'
                  }`}
                >
                  S
                </button>
              </div>
            </div>

            <div className="space-y-1.5 text-[10px] text-neutral-400">
              <label className="block">
                <div className="flex justify-between">
                  <span>Volume</span>
                  <span className="font-mono text-neutral-200">
                    {Math.round(leadTrack.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={leadTrack.volume}
                  onChange={(e) =>
                    updateLeadTrack({ volume: Number(e.target.value) })
                  }
                  className="w-full accent-sky-400"
                />
              </label>

              <label className="block">
                <div className="flex justify-between">
                  <span>Kick Ducking</span>
                  <span className="font-mono text-pink-300">
                    {Math.round(leadTrack.duckingAmount * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={leadTrack.duckingAmount}
                  onChange={(e) =>
                    updateLeadTrack({ duckingAmount: Number(e.target.value) })
                  }
                  className="w-full accent-pink-500"
                />
              </label>
            </div>
          </div>

          {/* 選択中ノートのクイック編集 */}
          {selectedNote ? (
            <div className="mt-2 pt-2 border-t border-neutral-800 space-y-1.5 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sky-300">
                  {midiToName(selectedNote.midi)}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateLeadNote(selectedNote.id, {
                        slide: !selectedNote.slide,
                      })
                    }
                    className={`px-1.5 py-0.5 rounded font-bold ${
                      selectedNote.slide
                        ? 'bg-amber-400 text-neutral-950'
                        : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    Slide
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      removeLeadNote(selectedNote.id);
                      setSelectedNoteId(null);
                    }}
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300"
                  >
                    削除
                  </button>
                </div>
              </div>
              <label className="block text-neutral-400">
                <div className="flex justify-between">
                  <span>Vel</span>
                  <span className="font-mono text-neutral-200">
                    {Math.round(selectedNote.velocity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={selectedNote.velocity}
                  onChange={(e) =>
                    updateLeadNote(selectedNote.id, {
                      velocity: Number(e.target.value),
                    })
                  }
                  className="w-full accent-sky-400"
                />
              </label>
            </div>
          ) : (
            <div className="text-[9px] text-neutral-500 leading-relaxed pt-2 border-t border-neutral-800/60">
              クリック配置＋ドラッグ伸縮
              <br />
              ダブルクリック: Slide切替
              <br />
              右クリック: 削除 / ホイール: 音域
            </div>
          )}
        </div>

        {/* ピアノ鍵盤列 (52px) */}
        <div
          style={{ width: KEYBOARD_WIDTH, height: viewportHeight }}
          onWheel={(e) => {
            e.preventDefault();
            setPitchScrollTop((prev) =>
              Math.max(0, Math.min(maxPitchScroll, prev + e.deltaY * 0.65))
            );
          }}
          className="shrink-0 relative overflow-hidden border-r border-neutral-700 bg-neutral-950"
        >
          <div
            style={{
              height: TOTAL_PIANO_HEIGHT,
              transform: `translateY(${-clampedPitchScroll}px)`,
            }}
          >
            {visibleKeys.map((midi) => {
              const pc = midi % 12;
              const isBlack = BLACK_KEY_OFFSETS.has(pc);
              const isC = pc === 0;
              const isRoot = pc === leadTrack.keyRoot;
              const isActive = activeKeyMidi === midi;

              return (
                <button
                  key={midi}
                  type="button"
                  onPointerDown={() => handlePlayKeyPreview(midi)}
                  style={{ height: KEY_ROW_HEIGHT }}
                  className={`w-full flex items-center justify-end pr-1 text-[9px] font-mono border-b transition-colors ${
                    isActive
                      ? 'bg-sky-400 text-neutral-950 border-sky-300 font-bold'
                      : isBlack
                        ? 'bg-neutral-900 hover:bg-neutral-700 text-neutral-400 border-neutral-800'
                        : 'bg-neutral-200 hover:bg-white text-neutral-800 border-neutral-400/70'
                  }`}
                >
                  {isRoot && !isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 mr-auto ml-1" />
                  )}
                  {(isC || isRoot || isActive) && <span>{midiToName(midi)}</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* タイムライン同期ピアノロールCanvas */}
        <div
          ref={viewportRef}
          onWheel={handleWheel}
          style={{ height: viewportHeight }}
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
              height: viewportHeight,
              cursor: cursorStyle,
              touchAction: 'none',
            }}
            className="block"
          />
          <canvas
            ref={playheadCanvasRef}
            style={{ width: viewportWidth, height: viewportHeight }}
            className="pointer-events-none absolute inset-0 block"
          />
        </div>
      </div>

      {/* 下部シンセ音作りドック（3タブ整理） */}
      {showSynthEditor && (
        <div className="px-3 py-2.5 bg-neutral-950/90 border-t border-neutral-800 text-xs space-y-2.5">
          {/* タブ切替 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-neutral-900 border border-neutral-800 rounded-lg p-0.5">
              {(
                [
                  { id: 'osc', label: '1. Osc / Layer / Pitch' },
                  { id: 'filter', label: '2. Filter / Amp Env' },
                  { id: 'fx', label: '3. Drive / Delay / Duck Reverb' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSynthTab(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                    synthTab === tab.id
                      ? 'bg-sky-500 text-neutral-950'
                      : 'text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                previewLeadNote(
                  audioEngine.getContext(),
                  60 + leadTrack.keyRoot,
                  params,
                  leadTrack.volume,
                  0.35
                )
              }
              className="px-2.5 py-1 rounded bg-sky-600/30 hover:bg-sky-500/40 border border-sky-500/60 text-sky-200 text-[11px] font-bold"
            >
              ▶ 現在の音色を試聴 ({NOTE_NAMES[leadTrack.keyRoot]}4)
            </button>
          </div>

          {/* Tab 1: Oscillator / Layer / Pitch Expression */}
          {synthTab === 'osc' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
              <div className="space-y-2">
                <div className="text-[10px] font-bold text-sky-300 uppercase">
                  Main Oscillator
                </div>
                <div className="flex items-center gap-1">
                  {(['sawtooth', 'square', 'triangle'] as LeadWaveform[]).map((wf) => (
                    <button
                      key={wf}
                      type="button"
                      onClick={() => updateLeadParams({ waveform: wf })}
                      className={`flex-1 py-1 rounded text-[10px] font-mono border ${
                        params.waveform === wf
                          ? 'bg-sky-500 text-neutral-950 border-sky-400 font-bold'
                          : 'bg-neutral-950 border-neutral-800 text-neutral-400'
                      }`}
                    >
                      {wf === 'sawtooth' ? 'Saw' : wf === 'square' ? 'Square' : 'Tri'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-neutral-400">Unison</span>
                  <div className="flex gap-1">
                    {([1, 3, 5, 7] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => updateLeadParams({ unisonVoices: v })}
                        className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                          params.unisonVoices === v
                            ? 'bg-sky-500 text-neutral-950 font-bold'
                            : 'bg-neutral-950 text-neutral-400'
                        }`}
                      >
                        {v}x
                      </button>
                    ))}
                  </div>
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Detune</span>
                    <span className="font-mono text-neutral-200">{params.detuneCents}ct</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={55}
                    step={1}
                    value={params.detuneCents}
                    onChange={(e) =>
                      updateLeadParams({ detuneCents: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-bold text-purple-300 uppercase">
                  Layers & Air
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Sub (-1oct)</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.subOctaveMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={params.subOctaveMix}
                    onChange={(e) =>
                      updateLeadParams({ subOctaveMix: Number(e.target.value) })
                    }
                    className="w-full accent-purple-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Sparkle (+1oct)</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.highOctaveMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={params.highOctaveMix}
                    onChange={(e) =>
                      updateLeadParams({ highOctaveMix: Number(e.target.value) })
                    }
                    className="w-full accent-pink-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Air Noise (抜け感)</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.noiseMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.6}
                    step={0.02}
                    value={params.noiseMix}
                    onChange={(e) =>
                      updateLeadParams({ noiseMix: Number(e.target.value) })
                    }
                    className="w-full accent-cyan-400"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-bold text-amber-300 uppercase">
                  Glide & Pitch Attack
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-neutral-400">Voice Mode</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateLeadParams({ monophonic: !params.monophonic })
                    }
                    className={`px-2 py-0.5 rounded font-bold ${
                      params.monophonic
                        ? 'bg-amber-400 text-neutral-950'
                        : 'bg-neutral-800 text-neutral-300'
                    }`}
                  >
                    {params.monophonic ? 'Mono (Legato)' : 'Poly'}
                  </button>
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Glide Time</span>
                    <span className="font-mono text-amber-200">{params.glideMs}ms</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={250}
                    step={2}
                    value={params.glideMs}
                    onChange={(e) =>
                      updateLeadParams({ glideMs: Number(e.target.value) })
                    }
                    className="w-full accent-amber-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Pitch Attack</span>
                    <span className="font-mono text-amber-200">
                      {params.pitchEnvSemitones > 0 ? '+' : ''}
                      {params.pitchEnvSemitones}st ({params.pitchEnvDecayMs}ms)
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={params.pitchEnvSemitones}
                      onChange={(e) =>
                        updateLeadParams({
                          pitchEnvSemitones: Number(e.target.value),
                        })
                      }
                      className="flex-1 accent-amber-400"
                    />
                    <input
                      type="range"
                      min={5}
                      max={150}
                      step={5}
                      value={params.pitchEnvDecayMs}
                      onChange={(e) =>
                        updateLeadParams({
                          pitchEnvDecayMs: Number(e.target.value),
                        })
                      }
                      className="w-16 accent-amber-300"
                    />
                  </div>
                </label>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-bold text-emerald-300 uppercase">
                  Vibrato & Stereo
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Vibrato Depth</span>
                    <span className="font-mono text-emerald-200">
                      {params.vibratoDepthCents}ct
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    step={1}
                    value={params.vibratoDepthCents}
                    onChange={(e) =>
                      updateLeadParams({
                        vibratoDepthCents: Number(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Rate / Delay</span>
                    <span className="font-mono text-emerald-200">
                      {params.vibratoRateHz.toFixed(1)}Hz / {params.vibratoDelayMs}ms
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="range"
                      min={2}
                      max={10}
                      step={0.2}
                      value={params.vibratoRateHz}
                      onChange={(e) =>
                        updateLeadParams({
                          vibratoRateHz: Number(e.target.value),
                        })
                      }
                      className="flex-1 accent-emerald-400"
                    />
                    <input
                      type="range"
                      min={0}
                      max={400}
                      step={10}
                      value={params.vibratoDelayMs}
                      onChange={(e) =>
                        updateLeadParams({
                          vibratoDelayMs: Number(e.target.value),
                        })
                      }
                      className="w-16 accent-emerald-300"
                    />
                  </div>
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Stereo Width</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.stereoWidth * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={params.stereoWidth}
                    onChange={(e) =>
                      updateLeadParams({ stereoWidth: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Tab 2: Filter & Amp ADSR */}
          {synthTab === 'filter' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-amber-300 uppercase">
                    Filter & Envelope
                  </span>
                  <div className="flex gap-1">
                    {(['lowpass', 'bandpass'] as const).map((ft) => (
                      <button
                        key={ft}
                        type="button"
                        onClick={() => updateLeadParams({ filterType: ft })}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                          params.filterType === ft
                            ? 'bg-amber-400 text-neutral-950 font-bold'
                            : 'bg-neutral-950 text-neutral-400'
                        }`}
                      >
                        {ft === 'lowpass' ? 'LPF' : 'BPF (Screech)'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-[10px]">
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Cutoff</span>
                      <span className="font-mono text-amber-200">
                        {params.cutoffHz >= 1000
                          ? `${(params.cutoffHz / 1000).toFixed(1)}kHz`
                          : `${params.cutoffHz}Hz`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={250}
                      max={18000}
                      step={50}
                      value={params.cutoffHz}
                      onChange={(e) =>
                        updateLeadParams({ cutoffHz: Number(e.target.value) })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Resonance (Q)</span>
                      <span className="font-mono text-amber-200">
                        {params.resonance.toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={16}
                      step={0.2}
                      value={params.resonance}
                      onChange={(e) =>
                        updateLeadParams({ resonance: Number(e.target.value) })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Filter Env Amt</span>
                      <span className="font-mono text-amber-200">
                        {params.filterEnvAmount > 0 ? '+' : ''}
                        {params.filterEnvAmount}Hz
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-6000}
                      max={12000}
                      step={200}
                      value={params.filterEnvAmount}
                      onChange={(e) =>
                        updateLeadParams({
                          filterEnvAmount: Number(e.target.value),
                        })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Filter Decay</span>
                      <span className="font-mono text-amber-200">
                        {params.filterEnvDecayMs}ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={800}
                      step={5}
                      value={params.filterEnvDecayMs}
                      onChange={(e) =>
                        updateLeadParams({
                          filterEnvDecayMs: Number(e.target.value),
                        })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-bold text-cyan-300 uppercase">
                  Amp Envelope (ADSR)
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-[10px]">
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Attack (立ち上がり)</span>
                      <span className="font-mono text-cyan-200">{params.attackMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={250}
                      step={1}
                      value={params.attackMs}
                      onChange={(e) =>
                        updateLeadParams({ attackMs: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Decay</span>
                      <span className="font-mono text-cyan-200">{params.decayMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={1000}
                      step={10}
                      value={params.decayMs}
                      onChange={(e) =>
                        updateLeadParams({ decayMs: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Sustain</span>
                      <span className="font-mono text-cyan-200">
                        {Math.round(params.sustain * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={params.sustain}
                      onChange={(e) =>
                        updateLeadParams({ sustain: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Release (余韻)</span>
                      <span className="font-mono text-cyan-200">{params.releaseMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={700}
                      step={5}
                      value={params.releaseMs}
                      onChange={(e) =>
                        updateLeadParams({ releaseMs: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Tab 3: Drive / Ping-Pong Delay / Ducking Reverb */}
          {synthTab === 'fx' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
              {/* Drive & Presence */}
              <div className="space-y-2">
                <div className="text-[10px] font-bold text-rose-300 uppercase">
                  Distortion / Screamer
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: 'soft', label: 'Soft' },
                      { id: 'hard', label: 'Hard' },
                      { id: 'scream', label: 'Scream' },
                      { id: 'fold', label: 'Fold' },
                    ] as { id: LeadDriveMode; label: string }[]
                  ).map((dm) => (
                    <button
                      key={dm.id}
                      type="button"
                      onClick={() => updateLeadParams({ driveMode: dm.id })}
                      className={`py-1 rounded text-[10px] font-mono ${
                        params.driveMode === dm.id
                          ? 'bg-rose-500 text-neutral-950 font-bold'
                          : 'bg-neutral-950 text-neutral-400'
                      }`}
                    >
                      {dm.label}
                    </button>
                  ))}
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Drive Amount</span>
                    <span className="font-mono text-rose-200">
                      {Math.round(params.driveAmount * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={params.driveAmount}
                    onChange={(e) =>
                      updateLeadParams({ driveAmount: Number(e.target.value) })
                    }
                    className="w-full accent-rose-500"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Presence (3.2kHz)</span>
                    <span className="font-mono text-rose-200">
                      {params.toneEqDb > 0 ? '+' : ''}
                      {params.toneEqDb.toFixed(1)}dB
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={10}
                    step={0.5}
                    value={params.toneEqDb}
                    onChange={(e) =>
                      updateLeadParams({ toneEqDb: Number(e.target.value) })
                    }
                    className="w-full accent-rose-400"
                  />
                </label>
              </div>

              {/* BPM Sync Ping-Pong Delay */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-sky-300 uppercase">
                    Ping-Pong Delay
                  </span>
                  <div className="flex gap-1">
                    {(
                      [
                        { id: '1/8', label: '1/8' },
                        { id: '3/16', label: '付点1/8' },
                        { id: '1/4', label: '1/4' },
                      ] as { id: LeadDelayDivision; label: string }[]
                    ).map((dd) => (
                      <button
                        key={dd.id}
                        type="button"
                        onClick={() => updateLeadParams({ delayDivision: dd.id })}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                          params.delayDivision === dd.id
                            ? 'bg-sky-500 text-neutral-950 font-bold'
                            : 'bg-neutral-950 text-neutral-400'
                        }`}
                      >
                        {dd.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Delay Mix</span>
                    <span className="font-mono text-sky-200">
                      {Math.round(params.delayMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.7}
                    step={0.02}
                    value={params.delayMix}
                    onChange={(e) =>
                      updateLeadParams({ delayMix: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Feedback</span>
                    <span className="font-mono text-sky-200">
                      {Math.round(params.delayFeedback * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.02}
                    value={params.delayFeedback}
                    onChange={(e) =>
                      updateLeadParams({ delayFeedback: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
              </div>

              {/* Ducking Stereo Reverb */}
              <div className="space-y-2">
                <div className="text-[10px] font-bold text-purple-300 uppercase">
                  Ducking Reverb
                </div>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Reverb Mix</span>
                    <span className="font-mono text-purple-200">
                      {Math.round(params.reverbMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.8}
                    step={0.02}
                    value={params.reverbMix}
                    onChange={(e) =>
                      updateLeadParams({ reverbMix: Number(e.target.value) })
                    }
                    className="w-full accent-purple-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Decay</span>
                    <span className="font-mono text-purple-200">
                      {params.reverbDecaySec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={4.0}
                    step={0.1}
                    value={params.reverbDecaySec}
                    onChange={(e) =>
                      updateLeadParams({
                        reverbDecaySec: Number(e.target.value),
                      })
                    }
                    className="w-full accent-purple-400"
                  />
                </label>
                <label className="block text-[10px]">
                  <div className="flex justify-between text-neutral-400">
                    <span>Reverb Ducking (濁り防止)</span>
                    <span className="font-mono text-pink-300">
                      {Math.round(params.reverbDucking * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.95}
                    step={0.05}
                    value={params.reverbDucking}
                    onChange={(e) =>
                      updateLeadParams({
                        reverbDucking: Number(e.target.value),
                      })
                    }
                    className="w-full accent-pink-400"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};