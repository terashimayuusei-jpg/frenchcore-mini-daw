import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import {
  BASS_PRESETS,
  generateBassFromChords,
  previewBassNote,
  resolveBassTrack,
} from '../audio/BassSynthEngine';
import { resolveLeadTrack } from '../audio/LeadSynthEngine';
import { NOTE_NAMES, resolveChordConfig } from '../audio/SynthPresets';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { BassDuckingMode, BassMode, BassNote } from '../types/project';

interface BassSynthPanelProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onStatusMessage: (msg: string) => void;
}

const MIN_MIDI = 24; // C1
const MAX_MIDI = 60; // C4
const TOTAL_KEYS = MAX_MIDI - MIN_MIDI + 1;
const KEY_ROW_HEIGHT = 15;
const TOTAL_PIANO_HEIGHT = TOTAL_KEYS * KEY_ROW_HEIGHT;
const KEYBOARD_WIDTH = 52;
const LEFT_CTRL_WIDTH = TIMELINE_HEADER_WIDTH - KEYBOARD_WIDTH;
const VIEWPORT_HEIGHT = 196;
const RESIZE_HANDLE_PX = 8;

const BLACK_KEY_OFFSETS = new Set([1, 3, 6, 8, 10]);

const GRID_OPTIONS: readonly { label: string; beats: number }[] = [
  { label: '1/1', beats: 4 },
  { label: '1/2', beats: 2 },
  { label: '1/4', beats: 1 },
  { label: '1/8', beats: 0.5 },
  { label: '1/16', beats: 0.25 },
];

interface BassDragState {
  mode: 'move' | 'resize' | 'draw';
  noteId: string;
  startBeatOrigin: number;
  durationOrigin: number;
  midiOrigin: number;
  pointerStartBeat: number;
  pointerStartMidi: number;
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
  return Math.max(0, Math.round(Math.round(beat / grid) * grid * 1000) / 1000);
}

export const BassSynthPanel: React.FC<BassSynthPanelProps> = ({
  pixelsPerBeat,
  scrollLeft,
  onScrollLeftChange,
  onZoomChange,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const updateBassTrack = useProjectStore((s) => s.updateBassTrack);
  const updateBassParams = useProjectStore((s) => s.updateBassParams);
  const applyBassPreset = useProjectStore((s) => s.applyBassPreset);
  const addBassNote = useProjectStore((s) => s.addBassNote);
  const addBassNotes = useProjectStore((s) => s.addBassNotes);
  const updateBassNote = useProjectStore((s) => s.updateBassNote);
  const removeBassNote = useProjectStore((s) => s.removeBassNote);
  const clearBassNotes = useProjectStore((s) => s.clearBassNotes);

  const bassTrack = useMemo(
    () => resolveBassTrack(project.bassTrack),
    [project.bassTrack]
  );
  const leadTrack = useMemo(
    () => resolveLeadTrack(project.leadTrack),
    [project.leadTrack]
  );
  const params = bassTrack.params;
  const totalBeats = project.totalBars * 4;

  const [collapsed, setCollapsed] = useState(false);
  const [showSynthEditor, setShowSynthEditor] = useState(true);
  const [gridBeats, setGridBeats] = useState<number>(0.5);
  const [defaultNoteLength, setDefaultNoteLength] = useState<number>(1);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [pitchScrollTop, setPitchScrollTop] = useState<number>(
    (MAX_MIDI - 43) * KEY_ROW_HEIGHT // G2 〜 E1 の美味しい帯域を初期表示
  );
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');
  const [activeKeyMidi, setActiveKeyMidi] = useState<number | null>(null);
  const [renderTick, setRenderTick] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const keyboardRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<BassDragState | null>(null);
  const panRef = useRef<{ startClientX: number; originScrollLeft: number } | null>(null);

  const maxPitchScroll = Math.max(0, TOTAL_PIANO_HEIGHT - VIEWPORT_HEIGHT);
  const clampedPitchScroll = Math.max(0, Math.min(maxPitchScroll, pitchScrollTop));

  const activePreset = useMemo(
    () => BASS_PRESETS.find((p) => p.id === params.presetId) ?? null,
    [params.presetId]
  );

  const selectedNote = useMemo(
    () => bassTrack.notes.find((n) => n.id === selectedNoteId) ?? null,
    [bassTrack.notes, selectedNoteId]
  );

  // Chords トラックのルート音ゴースト帯
  const chordRootSpans = useMemo(() => {
    const spans: Array<{ startBeat: number; endBeat: number; rootPc: number }> = [];
    for (const ev of project.builtinTrack.events) {
      if (ev.type !== 'supersaw-chords') continue;
      const cfg = resolveChordConfig(ev.params);
      if (cfg.chords.length === 0) continue;
      const blocks = Math.ceil(ev.durationBeats / cfg.beatsPerStep);
      for (let b = 0; b < blocks; b++) {
        const s = ev.startBeat + b * cfg.beatsPerStep;
        const e = Math.min(ev.startBeat + ev.durationBeats, s + cfg.beatsPerStep);
        const chord = cfg.chords[b % cfg.chords.length];
        spans.push({
          startBeat: s,
          endBeat: e,
          rootPc: (cfg.keyRoot + chord.rootOffset) % 12,
        });
      }
    }
    return spans;
  }, [project.builtinTrack.events]);

  useEffect(() => {
    if (collapsed) return;
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(220, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapsed]);

  // ホイール操作（{ passive: false } で preventDefault 警告を解消）
  useEffect(() => {
    if (collapsed) return;
    const vpEl = viewportRef.current;
    const kbEl = keyboardRef.current;

    const onViewportWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = vpEl?.getBoundingClientRect();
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
      e.preventDefault();
      setPitchScrollTop((prev) =>
        Math.max(0, Math.min(maxPitchScroll, prev + e.deltaY * 0.65))
      );
    };

    const onKeyboardWheel = (e: WheelEvent) => {
      e.preventDefault();
      setPitchScrollTop((prev) =>
        Math.max(0, Math.min(maxPitchScroll, prev + e.deltaY * 0.65))
      );
    };

    vpEl?.addEventListener('wheel', onViewportWheel, { passive: false });
    kbEl?.addEventListener('wheel', onKeyboardWheel, { passive: false });
    return () => {
      vpEl?.removeEventListener('wheel', onViewportWheel);
      kbEl?.removeEventListener('wheel', onKeyboardWheel);
    };
  }, [
    collapsed,
    viewportWidth,
    pixelsPerBeat,
    scrollLeft,
    maxPitchScroll,
    onZoomChange,
    onScrollLeftChange,
  ]);

  const handlePlayKeyPreview = useCallback(
    (midi: number) => {
      setActiveKeyMidi(midi);
      previewBassNote(audioEngine.getContext(), midi, params, bassTrack.volume, 0.3);
      window.setTimeout(() => {
        setActiveKeyMidi((curr) => (curr === midi ? null : curr));
      }, 220);
    },
    [params, bassTrack.volume]
  );

  // Delete キーで選択ノート削除
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedNoteId) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeBassNote(selectedNoteId);
        setSelectedNoteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNoteId, removeBassNote]);

  // ベースライン自動生成
  const handleAutoGenerate = (
    style: 'sustain' | 'offbeat' | 'rolling-8th',
    label: string
  ) => {
    const startB = project.loopEnabled ? project.loopStartBeat : 0;
    const endB = project.loopEnabled
      ? project.loopEndBeat
      : Math.min(totalBeats, 16);
    const notes = generateBassFromChords({
      builtinEvents: project.builtinTrack.events,
      startBeat: startB,
      endBeat: endB,
      style,
      fallbackKeyRoot: leadTrack.keyRoot,
    });
    if (notes.length === 0) return;
    addBassNotes(notes);
    onStatusMessage(
      `Chordsルートから「${label}」ベースを ${notes.length} 音生成しました。`
    );
  };

  // Canvas 描画
  useEffect(() => {
    if (collapsed) return;
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(VIEWPORT_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#09090d';
    ctx.fillRect(0, 0, viewportWidth, VIEWPORT_HEIGHT);

    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const midiToY = (midi: number) =>
      (MAX_MIDI - midi) * KEY_ROW_HEIGHT - clampedPitchScroll;

    const topMidi = Math.min(
      MAX_MIDI,
      MAX_MIDI - Math.floor(clampedPitchScroll / KEY_ROW_HEIGHT)
    );
    const bottomMidi = Math.max(
      MIN_MIDI,
      MAX_MIDI - Math.ceil((clampedPitchScroll + VIEWPORT_HEIGHT) / KEY_ROW_HEIGHT)
    );

    // 1. 横レーン背景
    for (let midi = topMidi; midi >= bottomMidi; midi--) {
      const y = midiToY(midi);
      const pc = midi % 12;
      const isBlack = BLACK_KEY_OFFSETS.has(pc);
      const isRoot = pc === leadTrack.keyRoot;

      ctx.fillStyle = isRoot
        ? 'rgba(16, 185, 129, 0.11)'
        : isBlack
          ? '#0b0c12'
          : '#12131b';
      ctx.fillRect(0, y, viewportWidth, KEY_ROW_HEIGHT);

      ctx.beginPath();
      ctx.moveTo(0, y + KEY_ROW_HEIGHT - 0.5);
      ctx.lineTo(viewportWidth, y + KEY_ROW_HEIGHT - 0.5);
      ctx.strokeStyle =
        pc === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.04)';
      ctx.stroke();
    }

    // 2. Chords ルート音ゴーストガイド
    for (const span of chordRootSpans) {
      const x1 = beatToX(span.startBeat);
      const x2 = beatToX(span.endBeat);
      if (x2 < 0 || x1 > viewportWidth) continue;
      const drawX = Math.max(0, x1);
      const drawW = Math.min(viewportWidth, x2) - drawX;
      if (drawW <= 0) continue;

      for (let midi = topMidi; midi >= bottomMidi; midi--) {
        if (midi % 12 !== span.rootPc) continue;
        const y = midiToY(midi);
        ctx.fillStyle = 'rgba(168, 85, 247, 0.24)';
        ctx.fillRect(drawX, y + 1, drawW, KEY_ROW_HEIGHT - 2);
      }
    }

    // 3. ループ範囲シェーディング
    if (project.loopEnabled && project.loopEndBeat > project.loopStartBeat) {
      const lx1 = beatToX(project.loopStartBeat);
      const lx2 = beatToX(project.loopEndBeat);
      ctx.fillStyle = 'rgba(236, 72, 153, 0.05)';
      ctx.fillRect(lx1, 0, lx2 - lx1, VIEWPORT_HEIGHT);
    }

    // 4. 縦グリッド線
    const visStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );

    if (gridBeats < 1 && gridBeats * pixelsPerBeat >= 6) {
      const sIdx = Math.floor(visStartBeat / gridBeats);
      const eIdx = Math.ceil(visEndBeat / gridBeats);
      for (let i = sIdx; i <= eIdx; i++) {
        const x = Math.round(beatToX(i * gridBeats)) + 0.5;
        if (x < -1 || x > viewportWidth + 1) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, VIEWPORT_HEIGHT);
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.stroke();
      }
    }

    for (let beat = visStartBeat; beat <= visEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, VIEWPORT_HEIGHT);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.07)';
      ctx.stroke();
    }

    // 5. ベースノート描画
    const drag = dragRef.current;
    const accent = activePreset?.color ?? '#10b981';

    for (const note of bassTrack.notes) {
      const isDraggingThis = drag && drag.noteId === note.id;
      const startB = isDraggingThis ? drag.previewStartBeat : note.startBeat;
      const durB = isDraggingThis ? drag.previewDurationBeats : note.durationBeats;
      const midi = isDraggingThis ? drag.previewMidi : note.midi;

      const x = beatToX(startB);
      const w = Math.max(8, durB * pixelsPerBeat);
      const y = midiToY(midi) + 1;
      const h = KEY_ROW_HEIGHT - 2;
      if (x + w < 0 || x > viewportWidth || y + h < 0 || y > VIEWPORT_HEIGHT) continue;

      const isSel = note.id === selectedNoteId;
      ctx.save();
      ctx.globalAlpha = bassTrack.muted ? 0.35 : 0.6 + note.velocity * 0.4;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 3);
      ctx.fillStyle = note.slide ? '#f59e0b' : accent;
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), 2);

      if (w >= 26) {
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.fillText(midiToName(midi), x + 4, y + h - 2.5);
      }
      ctx.restore();

      if (isSel) {
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 3);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
  }, [
    collapsed,
    viewportWidth,
    pixelsPerBeat,
    scrollLeft,
    clampedPitchScroll,
    totalBeats,
    gridBeats,
    bassTrack.notes,
    bassTrack.muted,
    leadTrack.keyRoot,
    project.loopEnabled,
    project.loopStartBeat,
    project.loopEndBeat,
    chordRootSpans,
    selectedNoteId,
    activePreset,
    renderTick,
  ]);

  // 60fps 赤線プレイヘッド
  useEffect(() => {
    if (collapsed) return;
    const canvas = playheadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(VIEWPORT_HEIGHT * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, VIEWPORT_HEIGHT);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, VIEWPORT_HEIGHT);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [collapsed, viewportWidth, pixelsPerBeat, scrollLeft]);

  // ポインター操作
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
  ): { note: BassNote; edge: 'body' | 'resize' } | null => {
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const midiToY = (m: number) => (MAX_MIDI - m) * KEY_ROW_HEIGHT - clampedPitchScroll;
    for (let i = bassTrack.notes.length - 1; i >= 0; i--) {
      const n = bassTrack.notes[i];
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

    if (e.button === 2) {
      e.preventDefault();
      if (hit) {
        removeBassNote(hit.note.id);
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
        startBeatOrigin: hit.note.startBeat,
        durationOrigin: hit.note.durationBeats,
        midiOrigin: hit.note.midi,
        pointerStartBeat: beat,
        pointerStartMidi: midi,
        previewStartBeat: hit.note.startBeat,
        previewDurationBeats: hit.note.durationBeats,
        previewMidi: hit.note.midi,
        moved: false,
      };
      setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const snappedStart = e.altKey
      ? Math.max(0, Math.round(beat * 100) / 100)
      : Math.max(0, Math.floor(beat / gridBeats) * gridBeats);
    const roundedStart = Math.round(snappedStart * 1000) / 1000;
    const initDur = Math.max(
      gridBeats,
      Math.min(defaultNoteLength, totalBeats - roundedStart)
    );

    const newNote: BassNote = {
      id: crypto.randomUUID(),
      midi,
      startBeat: roundedStart,
      durationBeats: Math.round(initDur * 1000) / 1000,
      velocity: 0.92,
      slide: false,
    };

    addBassNote(newNote);
    setSelectedNoteId(newNote.id);
    handlePlayKeyPreview(midi);

    dragRef.current = {
      mode: 'draw',
      noteId: newNote.id,
      startBeatOrigin: newNote.startBeat,
      durationOrigin: newNote.durationBeats,
      midiOrigin: midi,
      pointerStartBeat: beat,
      pointerStartMidi: midi,
      previewStartBeat: newNote.startBeat,
      previewDurationBeats: newNote.durationBeats,
      previewMidi: midi,
      moved: false,
    };
    setCursorStyle('ew-resize');
    e.currentTarget.setPointerCapture(e.pointerId);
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
      const nextStart = Math.max(
        0,
        Math.min(
          totalBeats - drag.durationOrigin,
          snapBeat(drag.startBeatOrigin + (beat - drag.pointerStartBeat), gridBeats, e.altKey)
        )
      );
      const nextMidi = Math.max(
        MIN_MIDI,
        Math.min(MAX_MIDI, drag.midiOrigin + (midi - drag.pointerStartMidi))
      );
      if (nextMidi !== drag.previewMidi) handlePlayKeyPreview(nextMidi);
      drag.previewStartBeat = nextStart;
      drag.previewMidi = nextMidi;
      drag.moved = true;
      setRenderTick((t) => t + 1);
      return;
    }

    const rawEnd =
      drag.mode === 'draw'
        ? Math.max(drag.startBeatOrigin + gridBeats, snapBeat(beat, gridBeats, e.altKey))
        : Math.max(
            drag.startBeatOrigin + 0.125,
            snapBeat(
              drag.startBeatOrigin + drag.durationOrigin + (beat - drag.pointerStartBeat),
              gridBeats,
              e.altKey
            )
          );
    drag.previewDurationBeats = Math.max(
      0.125,
      Math.min(totalBeats - drag.startBeatOrigin, rawEnd - drag.startBeatOrigin)
    );
    if (drag.mode === 'draw' && midi !== drag.previewMidi) {
      drag.previewMidi = midi;
      handlePlayKeyPreview(midi);
    }
    drag.moved = true;
    setRenderTick((t) => t + 1);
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
      updateBassNote(drag.noteId, {
        startBeat: drag.previewStartBeat,
        durationBeats: drag.previewDurationBeats,
        midi: drag.previewMidi,
      });
      setDefaultNoteLength(drag.previewDurationBeats);
      setRenderTick((t) => t + 1);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getPointerInfo(e);
    const hit = hitTestNote(x, y);
    if (!hit) return;
    updateBassNote(hit.note.id, { slide: !hit.note.slide });
  };

  const visibleKeys = useMemo(() => {
    const arr: number[] = [];
    for (let m = MAX_MIDI; m >= MIN_MIDI; m--) arr.push(m);
    return arr;
  }, []);

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden text-xs select-none">
      {/* 上部ツールバー */}
      <div className="px-3 py-2 border-b border-neutral-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-emerald-300">
              Bass Synth (Reese / Sub / Offbeat)
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 font-mono">
              {bassTrack.notes.length} notes
            </span>

            {/* Chordsからワンクリック自動生成 */}
            <div className="flex flex-wrap items-center gap-1 bg-neutral-950 border border-neutral-800 rounded p-0.5">
              <span className="text-[10px] text-purple-300 px-1 font-semibold">
                Chordsから自動生成:
              </span>
              <button
                type="button"
                onClick={() => handleAutoGenerate('sustain', 'Reese/Sub ロング')}
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-emerald-600/30 text-emerald-200 text-[10px]"
              >
                ロング
              </button>
              <button
                type="button"
                onClick={() => handleAutoGenerate('offbeat', 'Offbeat 裏打ち')}
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-amber-600/30 text-amber-200 text-[10px]"
              >
                裏打ち
              </button>
              <button
                type="button"
                onClick={() => handleAutoGenerate('rolling-8th', '8分ローリング')}
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-pink-600/30 text-pink-200 text-[10px]"
              >
                8分刻み
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
                      ? 'bg-emerald-500 text-neutral-950 font-bold'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowSynthEditor((v) => !v)}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[10px] text-emerald-200 font-semibold"
            >
              音作り {showSynthEditor ? '▲' : '▼'}
            </button>

            {bassTrack.notes.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Bass Synth のノートをすべて削除しますか？')) {
                    clearBassNotes();
                    setSelectedNoteId(null);
                  }
                }}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300 border border-neutral-700 text-[10px]"
              >
                全消去
              </button>
            )}

            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[10px]"
            >
              {collapsed ? '開く' : '折りたたむ'}
            </button>
          </div>
        </div>

        {/* プリセットバー */}
        {!collapsed && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-neutral-500">Presets:</span>
            {BASS_PRESETS.map((preset) => {
              const isActive = params.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    applyBassPreset(preset.params);
                    previewBassNote(
                      audioEngine.getContext(),
                      33 + (leadTrack.keyRoot % 12),
                      preset.params,
                      bassTrack.volume,
                      0.38
                    );
                    onStatusMessage(`Bass音色を「${preset.name}」に切り替えました。`);
                  }}
                  style={{
                    borderColor: isActive ? preset.color : undefined,
                    backgroundColor: isActive ? `${preset.color}28` : undefined,
                  }}
                  className={`px-2 py-0.5 rounded border text-[11px] font-semibold flex items-center gap-1.5 ${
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
        )}
      </div>

      {/* ピアノロール本体 */}
      {!collapsed && (
        <>
          <div className="flex">
            {/* 左トラックコントロール (196px) */}
            <div
              style={{ width: LEFT_CTRL_WIDTH, height: VIEWPORT_HEIGHT }}
              className="shrink-0 bg-neutral-900 border-r border-neutral-800 p-2.5 flex flex-col justify-between overflow-y-auto"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-300 truncate">
                    {activePreset?.name ?? 'Custom Bass'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateBassTrack({ muted: !bassTrack.muted })}
                      className={`w-5 h-5 rounded text-[10px] font-bold ${
                        bassTrack.muted
                          ? 'bg-red-600 text-white'
                          : 'bg-neutral-800 text-neutral-400'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBassTrack({ solo: !bassTrack.solo })}
                      className={`w-5 h-5 rounded text-[10px] font-bold ${
                        bassTrack.solo
                          ? 'bg-amber-400 text-neutral-950'
                          : 'bg-neutral-800 text-neutral-400'
                      }`}
                    >
                      S
                    </button>
                  </div>
                </div>

                <label className="block text-[10px] text-neutral-400">
                  <div className="flex justify-between">
                    <span>Volume</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(bassTrack.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={bassTrack.volume}
                    onChange={(e) =>
                      updateBassTrack({ volume: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-400"
                  />
                </label>

                {/* サイドチェインダッキング設定 */}
                <div className="space-y-1 text-[10px] text-neutral-400">
                  <div className="flex items-center justify-between">
                    <span>Sidechain</span>
                    <div className="flex gap-0.5 bg-neutral-950 rounded p-0.5 border border-neutral-800">
                      {(
                        [
                          { id: 'kick', label: 'Kick連動' },
                          { id: '4on4', label: '4つ打ち' },
                        ] as { id: BassDuckingMode; label: string }[]
                      ).map((dm) => (
                        <button
                          key={dm.id}
                          type="button"
                          onClick={() => updateBassTrack({ duckingMode: dm.id })}
                          className={`px-1 py-0.5 rounded text-[9px] font-bold ${
                            bassTrack.duckingMode === dm.id
                              ? 'bg-pink-500 text-neutral-950'
                              : 'text-neutral-400'
                          }`}
                        >
                          {dm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={bassTrack.duckingAmount}
                    onChange={(e) =>
                      updateBassTrack({ duckingAmount: Number(e.target.value) })
                    }
                    className="w-full accent-pink-500"
                  />
                </div>
              </div>

              {selectedNote ? (
                <div className="pt-1.5 border-t border-neutral-800 flex items-center justify-between text-[10px]">
                  <span className="font-mono font-bold text-emerald-300">
                    {midiToName(selectedNote.midi)}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateBassNote(selectedNote.id, { slide: !selectedNote.slide })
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
                        removeBassNote(selectedNote.id);
                        setSelectedNoteId(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300"
                    >
                      削除
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-[9px] text-neutral-500">
                  紫帯: Chordsルート / 右クリック: 削除
                </div>
              )}
            </div>

            {/* 鍵盤列 (52px) */}
            <div
              ref={keyboardRef}
              style={{ width: KEYBOARD_WIDTH, height: VIEWPORT_HEIGHT }}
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
                      className={`w-full flex items-center justify-end pr-1 text-[9px] font-mono border-b ${
                        isActive
                          ? 'bg-emerald-400 text-neutral-950 font-bold border-emerald-300'
                          : isBlack
                            ? 'bg-neutral-900 hover:bg-neutral-700 text-neutral-400 border-neutral-800'
                            : 'bg-neutral-200 hover:bg-white text-neutral-800 border-neutral-400/70'
                      }`}
                    >
                      {isRoot && !isActive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-auto ml-1" />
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
              style={{ height: VIEWPORT_HEIGHT }}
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
                  height: VIEWPORT_HEIGHT,
                  cursor: cursorStyle,
                  touchAction: 'none',
                }}
                className="block"
              />
              <canvas
                ref={playheadCanvasRef}
                style={{ width: viewportWidth, height: VIEWPORT_HEIGHT }}
                className="pointer-events-none absolute inset-0 block"
              />
            </div>
          </div>

          {/* 音作りパネル */}
          {showSynthEditor && (
            <div className="px-3 py-2.5 bg-neutral-950/90 border-t border-neutral-800 grid grid-cols-1 md:grid-cols-3 gap-3 text-[10px]">
              {/* 1. Mode / Oscillator */}
              <div className="space-y-2 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-300 uppercase">
                    Mode &amp; Low Layer
                  </span>
                  <div className="flex gap-1">
                    {(['reese', 'sub', 'offbeat'] as BassMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateBassParams({ mode: m })}
                        className={`px-1.5 py-0.5 rounded uppercase font-mono font-bold ${
                          params.mode === m
                            ? 'bg-emerald-500 text-neutral-950'
                            : 'bg-neutral-950 text-neutral-400'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block">
                  <div className="flex justify-between text-neutral-400">
                    <span>Sub Sine (モノ土台)</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.subSineMix * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={params.subSineMix}
                    onChange={(e) =>
                      updateBassParams({ subSineMix: Number(e.target.value) })
                    }
                    className="w-full accent-blue-400"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-neutral-400">
                    <span>Detune (うねり幅)</span>
                    <span className="font-mono text-neutral-200">
                      {params.detuneCents}ct
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    step={1}
                    value={params.detuneCents}
                    onChange={(e) =>
                      updateBassParams({ detuneCents: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-400"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-neutral-400">
                    <span>Mid Stereo Width</span>
                    <span className="font-mono text-neutral-200">
                      {Math.round(params.stereoWidth * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.8}
                    step={0.05}
                    value={params.stereoWidth}
                    onChange={(e) =>
                      updateBassParams({ stereoWidth: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-400"
                  />
                </label>
              </div>

              {/* 2. Filter & Movement LFO */}
              <div className="space-y-2 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
                <div className="font-bold text-amber-300 uppercase">
                  Filter &amp; Reese LFO
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Cutoff</span>
                      <span className="font-mono text-amber-200">
                        {params.cutoffHz}Hz
                      </span>
                    </div>
                    <input
                      type="range"
                      min={80}
                      max={3500}
                      step={20}
                      value={params.cutoffHz}
                      onChange={(e) =>
                        updateBassParams({ cutoffHz: Number(e.target.value) })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Reso (Q)</span>
                      <span className="font-mono text-amber-200">
                        {params.resonance.toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={10}
                      step={0.2}
                      value={params.resonance}
                      onChange={(e) =>
                        updateBassParams({ resonance: Number(e.target.value) })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Env Punch</span>
                      <span className="font-mono text-amber-200">
                        +{params.filterEnvAmount}Hz
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4000}
                      step={50}
                      value={params.filterEnvAmount}
                      onChange={(e) =>
                        updateBassParams({ filterEnvAmount: Number(e.target.value) })
                      }
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>LFO Wobble</span>
                      <span className="font-mono text-teal-200">
                        {params.lfoDepthHz}Hz ({params.lfoRateHz.toFixed(1)}Hz)
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <input
                        type="range"
                        min={0}
                        max={1200}
                        step={20}
                        value={params.lfoDepthHz}
                        onChange={(e) =>
                          updateBassParams({ lfoDepthHz: Number(e.target.value) })
                        }
                        className="flex-1 accent-teal-400"
                      />
                      <input
                        type="range"
                        min={0.1}
                        max={5}
                        step={0.1}
                        value={params.lfoRateHz}
                        onChange={(e) =>
                          updateBassParams({ lfoRateHz: Number(e.target.value) })
                        }
                        className="w-12 accent-teal-300"
                      />
                    </div>
                  </label>
                </div>
              </div>

              {/* 3. Glide / Drive / Envelope */}
              <div className="space-y-2 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-rose-300 uppercase">
                    Glide &amp; Saturation
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      previewBassNote(
                        audioEngine.getContext(),
                        24 + (leadTrack.keyRoot < 4 ? leadTrack.keyRoot + 12 : leadTrack.keyRoot),
                        params,
                        bassTrack.volume,
                        0.4
                      )
                    }
                    className="px-2 py-0.5 rounded bg-emerald-600/30 hover:bg-emerald-500/40 border border-emerald-500/60 text-emerald-200 font-bold"
                  >
                    ▶ 試聴
                  </button>
                </div>
                <label className="block">
                  <div className="flex justify-between text-neutral-400">
                    <span>Warm Drive (倍音補強)</span>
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
                      updateBassParams({ driveAmount: Number(e.target.value) })
                    }
                    className="w-full accent-rose-400"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Glide Time</span>
                      <span className="font-mono text-neutral-200">
                        {params.glideMs}ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={220}
                      step={5}
                      value={params.glideMs}
                      onChange={(e) =>
                        updateBassParams({ glideMs: Number(e.target.value) })
                      }
                      className="w-full accent-sky-400"
                    />
                  </label>
                  <label>
                    <div className="flex justify-between text-neutral-400">
                      <span>Release</span>
                      <span className="font-mono text-neutral-200">
                        {params.releaseMs}ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={400}
                      step={5}
                      value={params.releaseMs}
                      onChange={(e) =>
                        updateBassParams({ releaseMs: Number(e.target.value) })
                      }
                      className="w-full accent-sky-400"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};