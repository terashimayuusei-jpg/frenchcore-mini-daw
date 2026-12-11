import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import {
  LEAD_PRESETS,
  previewLeadNote,
  resolveLeadTrack,
} from '../audio/LeadSynthEngine';
import {
  arpeggiateSelectedNotes,
  generateChordArpNotes,
  generateHarmonyNotes,
  type ArpPattern,
  type HarmonyMode,
} from '../audio/LeadPatternTools';
import {
  CHORD_QUALITY_INTERVALS,
  NOTE_NAMES,
  resolveChordConfig,
} from '../audio/SynthPresets';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type {
  LeadDelayDivision,
  LeadDriveMode,
  LeadFilterPoint,
  LeadNote,
  LeadPitchBendPoint,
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
const TOTAL_KEYS = MAX_MIDI - MIN_MIDI + 1;
const KEY_ROW_HEIGHT = 16;
const TOTAL_PIANO_HEIGHT = TOTAL_KEYS * KEY_ROW_HEIGHT;
const KEYBOARD_WIDTH = 52;
const LEFT_CTRL_WIDTH = TIMELINE_HEADER_WIDTH - KEYBOARD_WIDTH;
const RESIZE_HANDLE_PX = 8;
const LANE_HEIGHT = 96;

const FILTER_MIN_HZ = 200;
const FILTER_MAX_HZ = 18000;
const LOG_F_MIN = Math.log2(FILTER_MIN_HZ);
const LOG_F_MAX = Math.log2(FILTER_MAX_HZ);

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
type EditTool = 'draw' | 'select';
type LaneMode = 'velocity' | 'pitch' | 'filter';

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

interface MarqueeBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface PianoDragState {
  mode: 'move' | 'resize' | 'draw' | 'marquee';
  anchorNoteId: string | null;
  pointerStartBeat: number;
  pointerStartMidi: number;
  originNotes: Map<
    string,
    { startBeat: number; durationBeats: number; midi: number }
  >;
  previewNotes: Map<
    string,
    { startBeat: number; durationBeats: number; midi: number }
  >;
  marquee?: MarqueeBox;
  additive?: boolean;
  initialSelection: Set<string>;
  moved: boolean;
}

interface LaneDragState {
  mode: 'velocity' | 'pitch' | 'filter';
  pointIndex?: number;
  velocityEdits?: Map<string, number>;
}

interface ClipboardData {
  baseBeat: number;
  notes: Omit<LeadNote, 'id'>[];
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

function filterHzToY(hz: number, h: number): number {
  const clamped = Math.max(FILTER_MIN_HZ, Math.min(FILTER_MAX_HZ, hz));
  const norm = (Math.log2(clamped) - LOG_F_MIN) / (LOG_F_MAX - LOG_F_MIN);
  return h - 8 - norm * (h - 16);
}

function yToFilterHz(y: number, h: number): number {
  const norm = Math.max(0, Math.min(1, (h - 8 - y) / Math.max(1, h - 16)));
  return Math.round(Math.pow(2, LOG_F_MIN + norm * (LOG_F_MAX - LOG_F_MIN)));
}

function pitchStToY(st: number, h: number): number {
  const clamped = Math.max(-12, Math.min(12, st));
  const norm = (clamped + 12) / 24;
  return h - 8 - norm * (h - 16);
}

function yToPitchSt(y: number, h: number): number {
  const norm = Math.max(0, Math.min(1, (h - 8 - y) / Math.max(1, h - 16)));
  const raw = norm * 24 - 12;
  // 0.5半音刻み（±0.4付近は0へ吸着）
  if (Math.abs(raw) < 0.35) return 0;
  return Math.round(raw * 2) / 2;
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
  const addLeadNotes = useProjectStore((s) => s.addLeadNotes);
  const updateLeadNote = useProjectStore((s) => s.updateLeadNote);
  const updateLeadNotes = useProjectStore((s) => s.updateLeadNotes);
  const removeLeadNote = useProjectStore((s) => s.removeLeadNote);
  const removeLeadNotes = useProjectStore((s) => s.removeLeadNotes);
  const replaceLeadNotes = useProjectStore((s) => s.replaceLeadNotes);
  const clearLeadNotes = useProjectStore((s) => s.clearLeadNotes);
  const setLeadPitchBendAutomation = useProjectStore(
    (s) => s.setLeadPitchBendAutomation
  );
  const setLeadFilterAutomation = useProjectStore(
    (s) => s.setLeadFilterAutomation
  );

  const leadTrack = useMemo(
    () => resolveLeadTrack(project.leadTrack),
    [project.leadTrack]
  );
  const params = leadTrack.params;
  const totalBeats = project.totalBars * 4;

  // ツール＆表示状態
  const [editTool, setEditTool] = useState<EditTool>('draw');
  const [gridBeats, setGridBeats] = useState<number>(0.25);
  const [defaultNoteLength, setDefaultNoteLength] = useState<number>(0.5);
  const [scaleSnap, setScaleSnap] = useState<boolean>(false);
  const [showGhostChords, setShowGhostChords] = useState<boolean>(true);
  const [viewHeightMode, setViewHeightMode] = useState<ViewHeightMode>('normal');
  const [showLane, setShowLane] = useState<boolean>(true);
  const [laneMode, setLaneMode] = useState<LaneMode>('velocity');
  const [showPatternTools, setShowPatternTools] = useState<boolean>(false);
  const [showSynthEditor, setShowSynthEditor] = useState<boolean>(true);
  const [synthTab, setSynthTab] = useState<SynthTab>('osc');
  const [arpPattern, setArpPattern] = useState<ArpPattern>('euphoric');
  const [arpStepBeats, setArpStepBeats] = useState<number>(0.25);

  // 選択・クリップボード・スクロール
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [clipboard, setClipboard] = useState<ClipboardData | null>(null);
  const [isPanelFocused, setIsPanelFocused] = useState<boolean>(false);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [pitchScrollTop, setPitchScrollTop] = useState<number>(
    (MAX_MIDI - 82) * KEY_ROW_HEIGHT
  );
  const [cursorStyle, setCursorStyle] = useState<string>('crosshair');
  const [activeKeyMidi, setActiveKeyMidi] = useState<number | null>(null);
  const [renderTick, setRenderTick] = useState<number>(0);

  // Ref
  const sectionRef = useRef<HTMLElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const laneCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lanePlayheadCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const dragRef = useRef<PianoDragState | null>(null);
  const laneDragRef = useRef<LaneDragState | null>(null);
  const previewPitchPointsRef = useRef<LeadPitchBendPoint[] | null>(null);
  const previewFilterPointsRef = useRef<LeadFilterPoint[] | null>(null);
  const previewVelocityRef = useRef | null>(null);

  const viewportHeight = VIEW_HEIGHTS[viewHeightMode];
  const maxPitchScroll = Math.max(0, TOTAL_PIANO_HEIGHT - viewportHeight);
  const clampedPitchScroll = Math.max(0, Math.min(maxPitchScroll, pitchScrollTop));

  const selectedNotes = useMemo(
    () => leadTrack.notes.filter((n) => selectedNoteIds.has(n.id)),
    [leadTrack.notes, selectedNoteIds]
  );

  const activePreset = useMemo(
    () => LEAD_PRESETS.find((p) => p.id === params.presetId) ?? null,
    [params.presetId]
  );

  // ノートが消えた場合の選択IDクリーンアップ
  useEffect(() => {
    const valid = new Set(leadTrack.notes.map((n) => n.id));
    setSelectedNoteIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [leadTrack.notes]);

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

  const handlePlayKeyPreview = useCallback(
    (midi: number) => {
      setActiveKeyMidi(midi);
      previewLeadNote(audioEngine.getContext(), midi, params, leadTrack.volume, 0.24);
      window.setTimeout(() => {
        setActiveKeyMidi((curr) => (curr === midi ? null : curr));
      }, 210);
    },
    [params, leadTrack.volume]
  );

  // --- コピー／ペースト／複製／全選択アクション ---
  const handleCopySelected = useCallback(() => {
    if (selectedNotes.length === 0) return;
    const minBeat = Math.min(...selectedNotes.map((n) => n.startBeat));
    setClipboard({
      baseBeat: minBeat,
      notes: selectedNotes.map(({ id: _id, ...rest }) => ({ ...rest })),
    });
    onStatusMessage(`Leadノート ${selectedNotes.length} 個をコピーしました。`);
  }, [selectedNotes, onStatusMessage]);

  const handlePasteClipboard = useCallback(
    (overrideBeat?: number) => {
      if (!clipboard || clipboard.notes.length === 0) return;
      const playheadBeat = audioEngine.getCurrentBeat();
      const targetBeat =
        overrideBeat !== undefined
          ? overrideBeat
          : snapBeat(playheadBeat, gridBeats, false);
      const delta = targetBeat - clipboard.baseBeat;

      const created: LeadNote[] = clipboard.notes
        .map((n) => ({
          ...n,
          id: crypto.randomUUID(),
          startBeat: Math.max(0, Math.round((n.startBeat + delta) * 1000) / 1000),
        }))
        .filter((n) => n.startBeat < totalBeats - 0.0625);

      if (created.length === 0) return;
      addLeadNotes(created);
      setSelectedNoteIds(new Set(created.map((n) => n.id)));
      onStatusMessage(
        `${created.length} 個のノートを ${targetBeat.toFixed(2)} 拍目にペーストしました。`
      );
    },
    [clipboard, gridBeats, totalBeats, addLeadNotes, onStatusMessage]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (selectedNotes.length === 0) return;
    const minStart = Math.min(...selectedNotes.map((n) => n.startBeat));
    const maxEnd = Math.max(
      ...selectedNotes.map((n) => n.startBeat + n.durationBeats)
    );
    // 選択範囲の幅をグリッド（最低1拍または選択幅）で切り上げて直後に複製
    const rawSpan = maxEnd - minStart;
    const stepUnit = rawSpan >= 2 ? Math.ceil(rawSpan / 4) * 4 : Math.max(gridBeats, rawSpan);
    const created: LeadNote[] = selectedNotes
      .map((n) => ({
        ...n,
        id: crypto.randomUUID(),
        startBeat: Math.round((n.startBeat + stepUnit) * 1000) / 1000,
      }))
      .filter((n) => n.startBeat < totalBeats - 0.0625);

    if (created.length === 0) return;
    addLeadNotes(created);
    setSelectedNoteIds(new Set(created.map((n) => n.id)));
    onStatusMessage(`${created.length} 個のノートを複製しました。`);
  }, [selectedNotes, gridBeats, totalBeats, addLeadNotes, onStatusMessage]);

  const handleSelectAll = useCallback(() => {
    if (leadTrack.notes.length === 0) return;
    setSelectedNoteIds(new Set(leadTrack.notes.map((n) => n.id)));
  }, [leadTrack.notes]);

  // --- ハモリ＆アルペジオ自動生成アクション ---
  const handleAddHarmony = (mode: HarmonyMode, label: string) => {
    const targets = selectedNotes.length > 0 ? selectedNotes : leadTrack.notes;
    if (targets.length === 0) {
      onStatusMessage('ハモリを追加するノートを先に配置してください。');
      return;
    }
    const harmony = generateHarmonyNotes(
      targets,
      mode,
      leadTrack.keyRoot,
      leadTrack.scale
    );
    addLeadNotes(harmony);
    setSelectedNoteIds(new Set(harmony.map((n) => n.id)));
    if (params.monophonic) {
      updateLeadParams({ monophonic: false });
      onStatusMessage(
        `${label} を ${harmony.length} 音追加しました（和音が鳴るよう Poly モードに自動切替しました）。`
      );
    } else {
      onStatusMessage(`${label} を ${harmony.length} 音追加しました。`);
    }
  };

  const handleArpeggiateSelection = () => {
    const targets = selectedNotes.length > 0 ? selectedNotes : leadTrack.notes;
    if (targets.length === 0) {
      onStatusMessage('アルペジオ変換するノートを選択または配置してください。');
      return;
    }
    const generated = arpeggiateSelectedNotes(
      targets,
      arpStepBeats,
      arpPattern,
      leadTrack.keyRoot,
      leadTrack.scale
    );
    replaceLeadNotes(
      targets.map((n) => n.id),
      generated
    );
    setSelectedNoteIds(new Set(generated.map((n) => n.id)));
    onStatusMessage(
      `${targets.length} ノートを「${arpPattern}」アルペジオ（${generated.length} 音）に変換しました。`
    );
  };

  const handleGenerateChordArp = () => {
    const startB = project.loopEnabled ? project.loopStartBeat : 0;
    const endB = project.loopEnabled
      ? project.loopEndBeat
      : Math.min(totalBeats, 16);
    const generated = generateChordArpNotes({
      builtinEvents: project.builtinTrack.events,
      startBeat: startB,
      endBeat: endB,
      stepBeats: arpStepBeats,
      pattern: arpPattern,
      keyRoot: leadTrack.keyRoot,
      scale: leadTrack.scale,
      baseOctave: 5,
    });
    if (generated.length === 0) return;
    addLeadNotes(generated);
    setSelectedNoteIds(new Set(generated.map((n) => n.id)));
    onStatusMessage(
      `コード連動アルペジオ（${generated.length} 音 / ${arpPattern}）を生成しました。`
    );
  };

  // --- キーボードショートカット（複数選択・コピペ・複製・矢印移動対応） ---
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

      const mod = e.ctrlKey || e.metaKey;

      // パネルにフォーカス中またはノート選択中のみショートカットを受け取る
      if (mod && e.key.toLowerCase() === 'a' && isPanelFocused) {
        e.preventDefault();
        handleSelectAll();
        return;
      }

      if (mod && e.key.toLowerCase() === 'c' && selectedNotes.length > 0) {
        e.preventDefault();
        handleCopySelected();
        return;
      }

      if (mod && e.key.toLowerCase() === 'v' && clipboard && isPanelFocused) {
        e.preventDefault();
        handlePasteClipboard();
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && selectedNotes.length > 0) {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (selectedNotes.length === 0) return;

      if (e.key === 'Escape') {
        setSelectedNoteIds(new Set());
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeLeadNotes(selectedNotes.map((n) => n.id));
        setSelectedNoteIds(new Set());
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const step = e.shiftKey ? 12 : 1;
        const delta = e.key === 'ArrowUp' ? step : -step;
        const updates = selectedNotes.map((n) => ({
          id: n.id,
          patch: { midi: Math.max(MIN_MIDI, Math.min(MAX_MIDI, n.midi + delta)) },
        }));
        updateLeadNotes(updates);
        if (updates.length === 1) {
          handlePlayKeyPreview(updates[0].patch.midi);
        }
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? gridBeats : -gridBeats;
        const updates = selectedNotes.map((n) => ({
          id: n.id,
          patch: {
            startBeat: Math.max(
              0,
              Math.min(totalBeats - n.durationBeats, n.startBeat + delta)
            ),
          },
        }));
        updateLeadNotes(updates);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isPanelFocused,
    selectedNotes,
    clipboard,
    gridBeats,
    totalBeats,
    handleSelectAll,
    handleCopySelected,
    handlePasteClipboard,
    handleDuplicateSelected,
    removeLeadNotes,
    updateLeadNotes,
    handlePlayKeyPreview,
  ]);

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

    // 1. 横レーン背景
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

      ctx.beginPath();
      ctx.moveTo(0, y + KEY_ROW_HEIGHT - 0.5);
      ctx.lineTo(viewportWidth, y + KEY_ROW_HEIGHT - 0.5);
      ctx.strokeStyle =
        pc === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 2. Chords ゴーストノート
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

    // 4. 縦グリッド線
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
    const velPreview = previewVelocityRef.current;
    const accent = activePreset?.color ?? '#38bdf8';

    for (const note of leadTrack.notes) {
      const p = drag?.previewNotes.get(note.id);
      const startB = p ? p.startBeat : note.startBeat;
      const durB = p ? p.durationBeats : note.durationBeats;
      const midi = p ? p.midi : note.midi;
      const vel = velPreview?.get(note.id) ?? note.velocity;

      const x = beatToX(startB);
      const w = Math.max(8, durB * pixelsPerBeat);
      const y = midiToY(midi) + 1;
      const h = KEY_ROW_HEIGHT - 2;

      if (x + w < 0 || x > viewportWidth || y + h < 0 || y > viewportHeight) continue;

      const isSelected = selectedNoteIds.has(note.id);
      const alpha = 0.52 + vel * 0.48;

      ctx.save();
      ctx.globalAlpha = leadTrack.muted ? 0.35 : alpha;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 3);
      ctx.fillStyle = note.slide ? '#f59e0b' : accent;
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), 2);

      if (note.slide && w >= 12) {
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 4, y + h - 3);
        ctx.lineTo(x + 11, y + 3);
        ctx.stroke();
      }

      if (w >= 26) {
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(midiToName(midi), x + (note.slide ? 14 : 4), y + h - 3);
      }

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

    // 6. 矩形範囲選択（Marquee）描画
    if (drag?.mode === 'marquee' && drag.marquee) {
      const rx = Math.min(drag.marquee.x1, drag.marquee.x2);
      const ry = Math.min(drag.marquee.y1, drag.marquee.y2);
      const rw = Math.abs(drag.marquee.x2 - drag.marquee.x1);
      const rh = Math.abs(drag.marquee.y2 - drag.marquee.y1);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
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
    selectedNoteIds,
    activePreset,
    isMidiInScale,
    renderTick,
  ]);

  // --- 下部レーン（Velocity / Pitch Bend / Filter Cutoff）描画 ---
  useEffect(() => {
    if (!showLane) return;
    const canvas = laneCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(LANE_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0b0c12';
    ctx.fillRect(0, 0, viewportWidth, LANE_HEIGHT);

    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    // 縦グリッド
    const visStartBeat = Math.max(0, Math.floor(scrollLeft / pixelsPerBeat) - 1);
    const visEndBeat = Math.min(
      totalBeats,
      Math.ceil((scrollLeft + viewportWidth) / pixelsPerBeat) + 1
    );
    for (let beat = visStartBeat; beat <= visEndBeat; beat++) {
      const x = Math.round(beatToX(beat)) + 0.5;
      const isBar = beat % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, LANE_HEIGHT);
      ctx.strokeStyle = isBar ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (laneMode === 'velocity') {
      // 横ガイド（50%, 100%）
      [0.5, 1.0].forEach((v) => {
        const y = LANE_HEIGHT - 6 - v * (LANE_HEIGHT - 14);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(viewportWidth, y);
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.stroke();
      });

      const velPreview = previewVelocityRef.current;
      const accent = activePreset?.color ?? '#38bdf8';

      for (const n of leadTrack.notes) {
        const x = beatToX(n.startBeat);
        if (x < -10 || x > viewportWidth + 10) continue;
        const vel = velPreview?.get(n.id) ?? n.velocity;
        const barH = Math.max(4, vel * (LANE_HEIGHT - 16));
        const y = LANE_HEIGHT - 6 - barH;
        const isSel = selectedNoteIds.has(n.id);

        ctx.strokeStyle = isSel ? '#ffffff' : accent;
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(x + 3, LANE_HEIGHT - 6);
        ctx.lineTo(x + 3, y);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x + 3, y, isSel ? 4 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? '#ffffff' : accent;
        ctx.fill();
      }
    } else if (laneMode === 'pitch') {
      // 基準線 (+12, 0, -12)
      const zeroY = pitchStToY(0, LANE_HEIGHT);
      ctx.beginPath();
      ctx.moveTo(0, zeroY);
      ctx.lineTo(viewportWidth, zeroY);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.25)';
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('+12st', 4, 12);
      ctx.fillText('0', 4, zeroY - 2);
      ctx.fillText('-12st', 4, LANE_HEIGHT - 4);

      const pts =
        previewPitchPointsRef.current ?? leadTrack.pitchBendAutomation ?? [];

      if (pts.length > 0) {
        ctx.beginPath();
        const firstY = pitchStToY(pts[0].semitones, LANE_HEIGHT);
        ctx.moveTo(0, firstY);
        for (const pt of pts) {
          ctx.lineTo(beatToX(pt.beat), pitchStToY(pt.semitones, LANE_HEIGHT));
        }
        const lastY = pitchStToY(pts[pts.length - 1].semitones, LANE_HEIGHT);
        ctx.lineTo(viewportWidth, lastY);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.stroke();

        // ポイント描画
        for (const pt of pts) {
          const px = beatToX(pt.beat);
          const py = pitchStToY(pt.semitones, LANE_HEIGHT);
          if (px < -10 || px > viewportWidth + 10) continue;
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#fbbf24';
          ctx.fill();
          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    } else if (laneMode === 'filter') {
      // 周波数ガイドライン
      const guides = [
        { hz: 10000, label: '10k' },
        { hz: 2000, label: '2k' },
        { hz: 500, label: '500Hz' },
      ];
      ctx.font = '9px ui-monospace, monospace';
      for (const g of guides) {
        const y = filterHzToY(g.hz, LANE_HEIGHT);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(viewportWidth, y);
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.32)';
        ctx.fillText(g.label, 4, y - 2);
      }

      const pts =
        previewFilterPointsRef.current ?? leadTrack.filterAutomation ?? [];
      const enabled = Boolean(leadTrack.filterAutomationEnabled);

      if (pts.length > 0) {
        ctx.save();
        ctx.globalAlpha = enabled ? 1.0 : 0.35;

        // 塗りつぶしエリア
        ctx.beginPath();
        const firstY = filterHzToY(pts[0].cutoffHz, LANE_HEIGHT);
        ctx.moveTo(0, LANE_HEIGHT);
        ctx.lineTo(0, firstY);
        for (const pt of pts) {
          ctx.lineTo(beatToX(pt.beat), filterHzToY(pt.cutoffHz, LANE_HEIGHT));
        }
        const lastY = filterHzToY(pts[pts.length - 1].cutoffHz, LANE_HEIGHT);
        ctx.lineTo(viewportWidth, lastY);
        ctx.lineTo(viewportWidth, LANE_HEIGHT);
        ctx.closePath();
        ctx.fillStyle = 'rgba(232, 121, 249, 0.14)';
        ctx.fill();

        // ライン
        ctx.beginPath();
        ctx.moveTo(0, firstY);
        for (const pt of pts) {
          ctx.lineTo(beatToX(pt.beat), filterHzToY(pt.cutoffHz, LANE_HEIGHT));
        }
        ctx.lineTo(viewportWidth, lastY);
        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 2;
        ctx.stroke();

        // ポイント
        for (const pt of pts) {
          const px = beatToX(pt.beat);
          const py = filterHzToY(pt.cutoffHz, LANE_HEIGHT);
          if (px < -10 || px > viewportWidth + 10) continue;
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#e879f9';
          ctx.fill();
          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }, [
    showLane,
    laneMode,
    viewportWidth,
    pixelsPerBeat,
    scrollLeft,
    totalBeats,
    leadTrack.notes,
    leadTrack.pitchBendAutomation,
    leadTrack.filterAutomation,
    leadTrack.filterAutomationEnabled,
    selectedNoteIds,
    activePreset,
    renderTick,
  ]);

  // --- 60fps 赤線再生ヘッド（ピアノロール＆下部レーン同時同期） ---
  useEffect(() => {
    const pianoCanvas = playheadCanvasRef.current;
    const laneCanvas = lanePlayheadCanvasRef.current;
    const pCtx = pianoCanvas?.getContext('2d') ?? null;
    const lCtx = laneCanvas?.getContext('2d') ?? null;
    const dpr = window.devicePixelRatio || 1;

    if (pianoCanvas) {
      pianoCanvas.width = Math.floor(viewportWidth * dpr);
      pianoCanvas.height = Math.floor(viewportHeight * dpr);
    }
    if (laneCanvas) {
      laneCanvas.width = Math.floor(viewportWidth * dpr);
      laneCanvas.height = Math.floor(LANE_HEIGHT * dpr);
    }

    let rafId = 0;
    const draw = () => {
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      const visible = x >= -4 && x <= viewportWidth + 4;

      if (pCtx) {
        pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        pCtx.clearRect(0, 0, viewportWidth, viewportHeight);
        if (visible) {
          pCtx.beginPath();
          pCtx.moveTo(x + 0.5, 0);
          pCtx.lineTo(x + 0.5, viewportHeight);
          pCtx.strokeStyle = '#ef4444';
          pCtx.lineWidth = 1.5;
          pCtx.stroke();
        }
      }

      if (lCtx && showLane) {
        lCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        lCtx.clearRect(0, 0, viewportWidth, LANE_HEIGHT);
        if (visible) {
          lCtx.beginPath();
          lCtx.moveTo(x + 0.5, 0);
          lCtx.lineTo(x + 0.5, LANE_HEIGHT);
          lCtx.strokeStyle = '#ef4444';
          lCtx.lineWidth = 1.5;
          lCtx.stroke();
        }
      }

      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, viewportHeight, pixelsPerBeat, scrollLeft, showLane]);

  // --- ピアノロール ポインター操作 ---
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
    setIsPanelFocused(true);
    const { x, y, beat, midi } = getPointerInfo(e);
    const hit = hitTestNote(x, y);

    // 右クリック削除
    if (e.button === 2) {
      e.preventDefault();
      if (hit) {
        removeLeadNote(hit.note.id);
        setSelectedNoteIds((prev) => {
          const next = new Set(prev);
          next.delete(hit.note.id);
          return next;
        });
      }
      return;
    }

    if (e.button !== 0) return;

    if (hit) {
      let nextSelection: Set<string>;
      if (e.shiftKey) {
        nextSelection = new Set(selectedNoteIds);
        if (nextSelection.has(hit.note.id)) nextSelection.delete(hit.note.id);
        else nextSelection.add(hit.note.id);
        setSelectedNoteIds(nextSelection);
        return;
      }

      if (selectedNoteIds.has(hit.note.id)) {
        nextSelection = new Set(selectedNoteIds);
      } else {
        nextSelection = new Set([hit.note.id]);
        setSelectedNoteIds(nextSelection);
      }

      setDefaultNoteLength(hit.note.durationBeats);
      handlePlayKeyPreview(hit.note.midi);

      const originNotes = new Map<
        string,
        { startBeat: number; durationBeats: number; midi: number }
      >();
      const previewNotes = new Map<
        string,
        { startBeat: number; durationBeats: number; midi: number }
      >();
      for (const n of leadTrack.notes) {
        if (nextSelection.has(n.id)) {
          const item = {
            startBeat: n.startBeat,
            durationBeats: n.durationBeats,
            midi: n.midi,
          };
          originNotes.set(n.id, item);
          previewNotes.set(n.id, { ...item });
        }
      }

      dragRef.current = {
        mode: hit.edge === 'resize' ? 'resize' : 'move',
        anchorNoteId: hit.note.id,
        pointerStartBeat: beat,
        pointerStartMidi: midi,
        originNotes,
        previewNotes,
        initialSelection: nextSelection,
        moved: false,
      };
      setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grabbing');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // 空き領域：Selectツール または Shift押下時は矩形選択（Marquee）
    if (editTool === 'select' || e.shiftKey) {
      const initialSel = e.shiftKey ? new Set(selectedNoteIds) : new Set<string>();
      if (!e.shiftKey) setSelectedNoteIds(new Set());
      dragRef.current = {
        mode: 'marquee',
        anchorNoteId: null,
        pointerStartBeat: beat,
        pointerStartMidi: midi,
        originNotes: new Map(),
        previewNotes: new Map(),
        marquee: { x1: x, y1: y, x2: x, y2: y },
        additive: e.shiftKey,
        initialSelection: initialSel,
        moved: false,
      };
      setCursorStyle('crosshair');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Drawツール空き領域：即ノート配置 → ドラッグで伸縮
    const snappedMidi = snapMidiToScale(midi);
    const snappedStart = e.altKey
      ? Math.max(0, Math.round(beat * 100) / 100)
      : Math.max(0, Math.floor(beat / gridBeats) * gridBeats);
    const roundedStart = Math.round(snappedStart * 1000) / 1000;
    const initDur = Math.max(
      gridBeats,
      Math.min(defaultNoteLength, totalBeats - roundedStart)
    );

    const newNote: LeadNote = {
      id: crypto.randomUUID(),
      midi: snappedMidi,
      startBeat: roundedStart,
      durationBeats: Math.round(initDur * 1000) / 1000,
      velocity: 0.9,
      slide: false,
    };

    addLeadNote(newNote);
    const newSel = new Set([newNote.id]);
    setSelectedNoteIds(newSel);
    handlePlayKeyPreview(snappedMidi);

    const originMap = new Map([
      [
        newNote.id,
        {
          startBeat: newNote.startBeat,
          durationBeats: newNote.durationBeats,
          midi: newNote.midi,
        },
      ],
    ]);
    const previewMap = new Map([
      [
        newNote.id,
        {
          startBeat: newNote.startBeat,
          durationBeats: newNote.durationBeats,
          midi: newNote.midi,
        },
      ],
    ]);

    dragRef.current = {
      mode: 'draw',
      anchorNoteId: newNote.id,
      pointerStartBeat: beat,
      pointerStartMidi: snappedMidi,
      originNotes: originMap,
      previewNotes: previewMap,
      initialSelection: newSel,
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
      if (!hit) setCursorStyle(editTool === 'select' ? 'default' : 'crosshair');
      else setCursorStyle(hit.edge === 'resize' ? 'ew-resize' : 'grab');
      return;
    }

    if (drag.mode === 'marquee' && drag.marquee) {
      drag.marquee.x2 = x;
      drag.marquee.y2 = y;
      drag.moved = true;

      const rx1 = Math.min(drag.marquee.x1, drag.marquee.x2);
      const rx2 = Math.max(drag.marquee.x1, drag.marquee.x2);
      const ry1 = Math.min(drag.marquee.y1, drag.marquee.y2);
      const ry2 = Math.max(drag.marquee.y1, drag.marquee.y2);

      const nextSel = new Set(drag.additive ? drag.initialSelection : []);
      const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
      const midiToY = (m: number) => (MAX_MIDI - m) * KEY_ROW_HEIGHT - clampedPitchScroll;

      for (const n of leadTrack.notes) {
        const nx1 = beatToX(n.startBeat);
        const nx2 = nx1 + Math.max(8, n.durationBeats * pixelsPerBeat);
        const ny1 = midiToY(n.midi);
        const ny2 = ny1 + KEY_ROW_HEIGHT;
        if (nx2 >= rx1 && nx1 <= rx2 && ny2 >= ry1 && ny1 <= ry2) {
          nextSel.add(n.id);
        }
      }
      setSelectedNoteIds(nextSel);
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.mode === 'move' && drag.anchorNoteId) {
      const anchor = drag.originNotes.get(drag.anchorNoteId);
      if (!anchor) return;
      const rawDeltaBeat = beat - drag.pointerStartBeat;
      const snappedAnchorBeat = snapBeat(
        anchor.startBeat + rawDeltaBeat,
        gridBeats,
        e.altKey
      );
      const deltaBeat = snappedAnchorBeat - anchor.startBeat;
      const deltaMidi = midi - drag.pointerStartMidi;

      // グループ全体が範囲外に出ないようクランプ
      let minStart = Infinity;
      let maxEnd = -Infinity;
      let minMidiVal = Infinity;
      let maxMidiVal = -Infinity;
      drag.originNotes.forEach((o) => {
        minStart = Math.min(minStart, o.startBeat);
        maxEnd = Math.max(maxEnd, o.startBeat + o.durationBeats);
        minMidiVal = Math.min(minMidiVal, o.midi);
        maxMidiVal = Math.max(maxMidiVal, o.midi);
      });

      const clampedDeltaBeat = Math.max(
        -minStart,
        Math.min(totalBeats - maxEnd, deltaBeat)
      );
      const clampedDeltaMidi = Math.max(
        MIN_MIDI - minMidiVal,
        Math.min(MAX_MIDI - maxMidiVal, deltaMidi)
      );

      const prevAnchorPreview = drag.previewNotes.get(drag.anchorNoteId);
      const nextAnchorMidi = snapMidiToScale(anchor.midi + clampedDeltaMidi);
      if (prevAnchorPreview && nextAnchorMidi !== prevAnchorPreview.midi) {
        handlePlayKeyPreview(nextAnchorMidi);
      }

      drag.originNotes.forEach((o, id) => {
        const nextMidi =
          drag.originNotes.size === 1
            ? snapMidiToScale(o.midi + clampedDeltaMidi)
            : Math.max(MIN_MIDI, Math.min(MAX_MIDI, o.midi + clampedDeltaMidi));
        drag.previewNotes.set(id, {
          startBeat: Math.round((o.startBeat + clampedDeltaBeat) * 1000) / 1000,
          durationBeats: o.durationBeats,
          midi: nextMidi,
        });
      });
      drag.moved = true;
      setRenderTick((t) => t + 1);
      return;
    }

    if ((drag.mode === 'resize' || drag.mode === 'draw') && drag.anchorNoteId) {
      const anchor = drag.originNotes.get(drag.anchorNoteId);
      if (!anchor) return;
      const targetEnd =
        drag.mode === 'draw'
          ? Math.max(anchor.startBeat + gridBeats, snapBeat(beat, gridBeats, e.altKey))
          : Math.max(
              anchor.startBeat + 0.125,
              snapBeat(
                anchor.startBeat + anchor.durationBeats + (beat - drag.pointerStartBeat),
                gridBeats,
                e.altKey
              )
            );
      const deltaDur = targetEnd - (anchor.startBeat + anchor.durationBeats);

      drag.originNotes.forEach((o, id) => {
        const nextDur = Math.max(
          0.125,
          Math.min(totalBeats - o.startBeat, o.durationBeats + deltaDur)
        );
        const nextMidi =
          drag.mode === 'draw' ? snapMidiToScale(midi) : o.midi;
        if (drag.mode === 'draw') {
          const prev = drag.previewNotes.get(id);
          if (prev && prev.midi !== nextMidi) handlePlayKeyPreview(nextMidi);
        }
        drag.previewNotes.set(id, {
          startBeat: o.startBeat,
          durationBeats: Math.round(nextDur * 1000) / 1000,
          midi: nextMidi,
        });
      });
      drag.moved = true;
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
    setCursorStyle(editTool === 'select' ? 'default' : 'crosshair');

    if (drag.mode === 'marquee') {
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.moved && drag.previewNotes.size > 0) {
      const updates: Array<{ id: string; patch: Partial<LeadNote> }> = [];
      drag.previewNotes.forEach((val, id) => {
        updates.push({
          id,
          patch: {
            startBeat: val.startBeat,
            durationBeats: val.durationBeats,
            midi: val.midi,
          },
        });
      });
      updateLeadNotes(updates);
      if (drag.anchorNoteId) {
        const a = drag.previewNotes.get(drag.anchorNoteId);
        if (a) setDefaultNoteLength(a.durationBeats);
      }
      setRenderTick((t) => t + 1);
    }
  };

  // --- 下部レーン ポインター操作（Velocity / Pitch Bend / Filter） ---
  const applyVelocityAtPointer = (x: number, y: number, edits: Map<string, number>) => {
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;
    const norm = Math.max(0.1, Math.min(1.0, (LANE_HEIGHT - 6 - y) / (LANE_HEIGHT - 16)));
    const vel = Math.round(norm * 100) / 100;

    // 複数選択中なら選択ノートのみ対象、未選択なら全ノート対象
    const targets = selectedNotes.length > 0 ? selectedNotes : leadTrack.notes;
    const hitRadius = Math.max(10, Math.min(20, gridBeats * pixelsPerBeat * 0.6));
    let changed = false;

    for (const n of targets) {
      const nx = beatToX(n.startBeat) + 3;
      if (Math.abs(nx - x) <= hitRadius) {
        edits.set(n.id, vel);
        changed = true;
      }
    }
    if (changed) {
      previewVelocityRef.current = new Map(edits);
      setRenderTick((t) => t + 1);
    }
  };

  const handleLanePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setIsPanelFocused(true);
    const canvas = laneCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));
    const beatToX = (b: number) => b * pixelsPerBeat - scrollLeft;

    if (laneMode === 'velocity') {
      if (e.button !== 0) return;
      const edits = new Map<string, number>();
      laneDragRef.current = { mode: 'velocity', velocityEdits: edits };
      applyVelocityAtPointer(x, y, edits);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (laneMode === 'pitch') {
      const pts = [...(leadTrack.pitchBendAutomation ?? [])];
      const hitIdx = pts.findIndex((pt) => {
        const dx = beatToX(pt.beat) - x;
        const dy = pitchStToY(pt.semitones, LANE_HEIGHT) - y;
        return Math.hypot(dx, dy) <= 10;
      });

      if (e.button === 2) {
        e.preventDefault();
        if (hitIdx >= 0) {
          pts.splice(hitIdx, 1);
          setLeadPitchBendAutomation(pts);
        }
        return;
      }
      if (e.button !== 0) return;

      let activeIdx = hitIdx;
      if (activeIdx < 0) {
        const newPt: LeadPitchBendPoint = {
          beat: snapBeat(beat, gridBeats, e.altKey),
          semitones: yToPitchSt(y, LANE_HEIGHT),
        };
        pts.push(newPt);
        pts.sort((a, b) => a.beat - b.beat);
        activeIdx = pts.indexOf(newPt);
      }
      previewPitchPointsRef.current = pts;
      laneDragRef.current = { mode: 'pitch', pointIndex: activeIdx };
      setRenderTick((t) => t + 1);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (laneMode === 'filter') {
      const pts = [...(leadTrack.filterAutomation ?? [])];
      const hitIdx = pts.findIndex((pt) => {
        const dx = beatToX(pt.beat) - x;
        const dy = filterHzToY(pt.cutoffHz, LANE_HEIGHT) - y;
        return Math.hypot(dx, dy) <= 10;
      });

      if (e.button === 2) {
        e.preventDefault();
        if (hitIdx >= 0) {
          pts.splice(hitIdx, 1);
          setLeadFilterAutomation(pts);
        }
        return;
      }
      if (e.button !== 0) return;

      if (!leadTrack.filterAutomationEnabled) {
        updateLeadTrack({ filterAutomationEnabled: true });
      }

      let activeIdx = hitIdx;
      if (activeIdx < 0) {
        const newPt: LeadFilterPoint = {
          beat: snapBeat(beat, gridBeats, e.altKey),
          cutoffHz: yToFilterHz(y, LANE_HEIGHT),
        };
        pts.push(newPt);
        pts.sort((a, b) => a.beat - b.beat);
        activeIdx = pts.indexOf(newPt);
      }
      previewFilterPointsRef.current = pts;
      laneDragRef.current = { mode: 'filter', pointIndex: activeIdx };
      setRenderTick((t) => t + 1);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleLanePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = laneDragRef.current;
    const canvas = laneCanvasRef.current;
    if (!drag || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const beat = Math.max(0, Math.min(totalBeats, (x + scrollLeft) / pixelsPerBeat));

    if (drag.mode === 'velocity' && drag.velocityEdits) {
      applyVelocityAtPointer(x, y, drag.velocityEdits);
      return;
    }

    if (drag.mode === 'pitch' && previewPitchPointsRef.current && drag.pointIndex !== undefined) {
      const pts = [...previewPitchPointsRef.current];
      const target = pts[drag.pointIndex];
      if (!target) return;
      target.beat = snapBeat(beat, gridBeats, e.altKey);
      target.semitones = yToPitchSt(y, LANE_HEIGHT);
      pts.sort((a, b) => a.beat - b.beat);
      drag.pointIndex = pts.indexOf(target);
      previewPitchPointsRef.current = pts;
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.mode === 'filter' && previewFilterPointsRef.current && drag.pointIndex !== undefined) {
      const pts = [...previewFilterPointsRef.current];
      const target = pts[drag.pointIndex];
      if (!target) return;
      target.beat = snapBeat(beat, gridBeats, e.altKey);
      target.cutoffHz = yToFilterHz(y, LANE_HEIGHT);
      pts.sort((a, b) => a.beat - b.beat);
      drag.pointIndex = pts.indexOf(target);
      previewFilterPointsRef.current = pts;
      setRenderTick((t) => t + 1);
    }
  };

  const handleLanePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = laneDragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    laneDragRef.current = null;

    if (drag.mode === 'velocity' && drag.velocityEdits) {
      const updates: Array<{ id: string; patch: Partial<LeadNote> }> = [];
      drag.velocityEdits.forEach((velocity, id) => {
        updates.push({ id, patch: { velocity } });
      });
      previewVelocityRef.current = null;
      if (updates.length > 0) updateLeadNotes(updates);
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.mode === 'pitch' && previewPitchPointsRef.current) {
      const pts = previewPitchPointsRef.current;
      previewPitchPointsRef.current = null;
      setLeadPitchBendAutomation(pts);
      setRenderTick((t) => t + 1);
      return;
    }

    if (drag.mode === 'filter' && previewFilterPointsRef.current) {
      const pts = previewFilterPointsRef.current;
      previewFilterPointsRef.current = null;
      setLeadFilterAutomation(pts);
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
    e.preventDefault();
    setPitchScrollTop((prev) =>
      Math.max(0, Math.min(maxPitchScroll, prev + e.deltaY * 0.65))
    );
  };

  const visibleKeys = useMemo(() => {
    const arr: number[] = [];
    for (let m = MAX_MIDI; m >= MIN_MIDI; m--) arr.push(m);
    return arr;
  }, []);

  const firstSelectedNote = selectedNotes[0] ?? null;

  return (
    <section
      ref={sectionRef}
      onMouseDown={() => setIsPanelFocused(true)}
      className={`bg-neutral-900 border rounded-xl overflow-hidden transition-colors ${
        isPanelFocused ? 'border-sky-500/50' : 'border-neutral-800'
      }`}
    >
      {/* 上部ツールバー */}
      <div className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-sky-300">Lead Synth</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 font-mono">
              {leadTrack.notes.length} notes
              {selectedNotes.length > 0 && ` (${selectedNotes.length} 選択)`}
            </span>

            {/* ツール切替: Draw / Select */}
            <div className="flex items-center gap-0.5 bg-neutral-950 border border-neutral-800 rounded p-0.5">
              <button
                type="button"
                onClick={() => setEditTool('draw')}
                title="ペンツール（Shift+ドラッグで一時的に範囲選択も可能）"
                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  editTool === 'draw'
                    ? 'bg-sky-500 text-neutral-950'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                ✏ Draw
              </button>
              <button
                type="button"
                onClick={() => setEditTool('select')}
                title="矩形範囲選択ツール"
                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  editTool === 'select'
                    ? 'bg-sky-500 text-neutral-950'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                ⬚ Select
              </button>
            </div>

            {/* コピペ＆複製クイックボタン */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleCopySelected}
                disabled={selectedNotes.length === 0}
                title="選択ノートをコピー (Ctrl+C)"
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-neutral-200 text-[10px]"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => handlePasteClipboard()}
                disabled={!clipboard}
                title="再生ヘッド位置にペースト (Ctrl+V)"
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-neutral-200 text-[10px]"
              >
                Paste
              </button>
              <button
                type="button"
                onClick={handleDuplicateSelected}
                disabled={selectedNotes.length === 0}
                title="選択ノートを直後に複製 (Ctrl+D)"
                className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-neutral-200 text-[10px]"
              >
                Dup
              </button>
            </div>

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
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                showGhostChords
                  ? 'bg-purple-500/20 border-purple-500/60 text-purple-200'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-400'
              }`}
            >
              Chordsゴースト: {showGhostChords ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
              onClick={() => setShowPatternTools((v) => !v)}
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                showPatternTools
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              アルペジオ/ハモリ {showPatternTools ? '▲' : '▼'}
            </button>

            <button
              type="button"
              onClick={() => setShowLane((v) => !v)}
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                showLane
                  ? 'bg-fuchsia-500/20 border-fuchsia-500/60 text-fuchsia-200'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-300'
              }`}
            >
              レーン {showLane ? '▲' : '▼'}
            </button>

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
                    setSelectedNoteIds(new Set());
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

        {/* Phase 2: アルペジオ＆ハモリ自動生成バー */}
        {showPatternTools && (
          <div className="pt-2 border-t border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {/* ハモリ生成 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-amber-300">
                ハモリ追加 ({selectedNotes.length > 0 ? `${selectedNotes.length}選択` : '全音'}):
              </span>
              {(
                [
                  { mode: 'scale+3', label: '+3度 (Scale)' },
                  { mode: 'scale-3', label: '-3度 (Scale)' },
                  { mode: 'fifth+7', label: '+5度' },
                  { mode: 'oct+1', label: '+1oct' },
                  { mode: 'oct-1', label: '-1oct' },
                ] as { mode: HarmonyMode; label: string }[]
              ).map((h) => (
                <button
                  key={h.mode}
                  type="button"
                  onClick={() => handleAddHarmony(h.mode, h.label)}
                  className="px-2 py-0.5 rounded bg-neutral-950 hover:bg-amber-500/20 border border-neutral-700 hover:border-amber-400/60 text-amber-200 text-[10px] font-semibold"
                >
                  {h.label}
                </button>
              ))}
            </div>

            {/* アルペジオ生成 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-cyan-300">アルペジオ:</span>
              <select
                value={arpPattern}
                onChange={(e) => setArpPattern(e.target.value as ArpPattern)}
                className="bg-neutral-950 border border-neutral-700 rounded px-1.5 py-0.5 text-[10px] text-neutral-200"
              >
                <option value="euphoric">Euphoric (1-5-8-5-3-5-8-5)</option>
                <option value="up">Up (上昇)</option>
                <option value="down">Down (下降)</option>
                <option value="up-down">Up-Down (往復)</option>
                <option value="oct-jump">Octave Jump</option>
              </select>
              <select
                value={arpStepBeats}
                onChange={(e) => setArpStepBeats(Number(e.target.value))}
                className="bg-neutral-950 border border-neutral-700 rounded px-1.5 py-0.5 text-[10px] font-mono text-neutral-200"
              >
                <option value={0.5}>1/8</option>
                <option value={0.25}>1/16</option>
                <option value={0.125}>1/32</option>
                <option value={1 / 6}>1/16T</option>
              </select>
              <button
                type="button"
                onClick={handleArpeggiateSelection}
                className="px-2 py-0.5 rounded bg-cyan-600/30 hover:bg-cyan-500/40 border border-cyan-500/60 text-cyan-100 text-[10px] font-bold"
              >
                選択ノートを変換
              </button>
              <button
                type="button"
                onClick={handleGenerateChordArp}
                title="ループ範囲内の Supersaw Chords のコード進行に沿って自動生成"
                className="px-2 py-0.5 rounded bg-purple-600/30 hover:bg-purple-500/40 border border-purple-500/60 text-purple-100 text-[10px] font-bold"
              >
                Chordsから自動生成
              </button>
            </div>
          </div>
        )}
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

          {/* 選択中ノートのクイック編集（複数一括にも対応） */}
          {firstSelectedNote ? (
            <div className="mt-2 pt-2 border-t border-neutral-800 space-y-1.5 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sky-300">
                  {selectedNotes.length === 1
                    ? midiToName(firstSelectedNote.midi)
                    : `${selectedNotes.length} notes`}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const nextSlide = !firstSelectedNote.slide;
                      updateLeadNotes(
                        selectedNotes.map((n) => ({
                          id: n.id,
                          patch: { slide: nextSlide },
                        }))
                      );
                    }}
                    className={`px-1.5 py-0.5 rounded font-bold ${
                      firstSelectedNote.slide
                        ? 'bg-amber-400 text-neutral-950'
                        : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    Slide
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      removeLeadNotes(selectedNotes.map((n) => n.id));
                      setSelectedNoteIds(new Set());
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
                    {Math.round(firstSelectedNote.velocity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={firstSelectedNote.velocity}
                  onChange={(e) => {
                    const velocity = Number(e.target.value);
                    updateLeadNotes(
                      selectedNotes.map((n) => ({ id: n.id, patch: { velocity } }))
                    );
                  }}
                  className="w-full accent-sky-400"
                />
              </label>
            </div>
          ) : (
            <div className="text-[9px] text-neutral-500 leading-relaxed pt-2 border-t border-neutral-800/60">
              Shift+ドラッグ: 範囲選択
              <br />
              Ctrl+C/V/D: コピペ/複製
              <br />
              Wクリック: Slide / 右クリック: 削除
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

      {/* Phase 2: タイムライン同期 下部レーン（Velocity / Pitch Bend / Filter Cutoff） */}
      {showLane && (
        <div className="flex border-t border-neutral-800 select-none">
          {/* 左コントロール (248px = TIMELINE_HEADER_WIDTH) */}
          <div
            style={{ width: TIMELINE_HEADER_WIDTH, height: LANE_HEIGHT }}
            className="shrink-0 bg-neutral-900 border-r border-neutral-800 p-2 flex flex-col justify-between text-[10px]"
          >
            <div className="grid grid-cols-3 gap-1 bg-neutral-950 border border-neutral-800 rounded p-0.5">
              {(
                [
                  { id: 'velocity', label: 'Velocity' },
                  { id: 'pitch', label: 'Pitch' },
                  { id: 'filter', label: 'Filter' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setLaneMode(m.id)}
                  className={`py-0.5 rounded font-bold transition-colors ${
                    laneMode === m.id
                      ? m.id === 'velocity'
                        ? 'bg-sky-500 text-neutral-950'
                        : m.id === 'pitch'
                          ? 'bg-amber-400 text-neutral-950'
                          : 'bg-fuchsia-500 text-neutral-950'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {laneMode === 'velocity' && (
              <div className="space-y-1">
                <div className="text-[9px] text-neutral-400">
                  ドラッグで強弱をなぞり描き
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const targets =
                        selectedNotes.length > 0 ? selectedNotes : leadTrack.notes;
                      updateLeadNotes(
                        targets.map((n) => ({ id: n.id, patch: { velocity: 0.9 } }))
                      );
                    }}
                    className="flex-1 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200"
                  >
                    90%均一化
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targets = [
                        ...(selectedNotes.length > 0 ? selectedNotes : leadTrack.notes),
                      ].sort((a, b) => a.startBeat - b.startBeat);
                      if (targets.length < 2) return;
                      updateLeadNotes(
                        targets.map((n, i) => ({
                          id: n.id,
                          patch: {
                            velocity:
                              Math.round(
                                (0.35 + 0.65 * (i / (targets.length - 1))) * 100
                              ) / 100,
                          },
                        }))
                      );
                    }}
                    className="flex-1 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-sky-200"
                  >
                    クレッシェンド
                  </button>
                </div>
              </div>
            )}

            {laneMode === 'pitch' && (
              <div className="space-y-1">
                <div className="text-[9px] text-neutral-400">
                  左クリック: 点追加/移動 ・ 右: 削除
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const s = project.loopEnabled ? project.loopStartBeat : 0;
                      const e = project.loopEnabled
                        ? project.loopEndBeat
                        : Math.min(totalBeats, 16);
                      setLeadPitchBendAutomation([
                        { beat: s, semitones: 0 },
                        { beat: Math.max(s + 0.5, e - 1), semitones: 0 },
                        { beat: e, semitones: 12 },
                      ]);
                      onStatusMessage('ループ終端に +12st ピッチアップ曲線を作成しました。');
                    }}
                    className="flex-1 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-amber-200"
                  >
                    +1oct上昇
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeadPitchBendAutomation([])}
                    className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300"
                  >
                    クリア
                  </button>
                </div>
              </div>
            )}

            {laneMode === 'filter' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      updateLeadTrack({
                        filterAutomationEnabled: !leadTrack.filterAutomationEnabled,
                      })
                    }
                    className={`px-2 py-0.5 rounded font-bold ${
                      leadTrack.filterAutomationEnabled
                        ? 'bg-fuchsia-500 text-neutral-950'
                        : 'bg-neutral-800 text-neutral-400'
                    }`}
                  >
                    Filter Auto: {leadTrack.filterAutomationEnabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeadFilterAutomation([])}
                    className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300"
                  >
                    クリア
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const s = project.loopEnabled ? project.loopStartBeat : 0;
                    const e = project.loopEnabled
                      ? project.loopEndBeat
                      : Math.min(totalBeats, 16);
                    updateLeadTrack({ filterAutomationEnabled: true });
                    setLeadFilterAutomation([
                      { beat: s, cutoffHz: 320 },
                      { beat: s + (e - s) * 0.75, cutoffHz: 4200 },
                      { beat: e, cutoffHz: 18000 },
                    ]);
                    onStatusMessage('ビルドアップ用フィルター開閉カーブを生成しました。');
                  }}
                  className="w-full py-0.5 rounded bg-fuchsia-600/30 hover:bg-fuchsia-500/40 border border-fuchsia-500/50 text-fuchsia-200 font-semibold"
                >
                  ビルドアップ開閉カーブ生成
                </button>
              </div>
            )}
          </div>

          {/* 右レーンCanvas（ピアノロールと横スクロール・ズーム完全同期） */}
          <div
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
                onZoomChange(pixelsPerBeat * factor, viewportWidth / 2);
              } else {
                e.preventDefault();
                const delta =
                  Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
                onScrollLeftChange(scrollLeft + delta);
              }
            }}
            style={{ height: LANE_HEIGHT }}
            className="relative flex-1 min-w-0 overflow-hidden bg-neutral-950"
          >
            <canvas
              ref={laneCanvasRef}
              onPointerDown={handleLanePointerDown}
              onPointerMove={handleLanePointerMove}
              onPointerUp={handleLanePointerUp}
              onPointerCancel={handleLanePointerUp}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                width: viewportWidth,
                height: LANE_HEIGHT,
                cursor: 'crosshair',
                touchAction: 'none',
              }}
              className="block"
            />
            <canvas
              ref={lanePlayheadCanvasRef}
              style={{ width: viewportWidth, height: LANE_HEIGHT }}
              className="pointer-events-none absolute inset-0 block"
            />
          </div>
        </div>
      )}

      {/* 下部シンセ音作りドック（3タブ整理） */}
      {showSynthEditor && (
        <div className="px-3 py-2.5 bg-neutral-950/90 border-t border-neutral-800 text-xs space-y-2.5">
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

          {synthTab === 'fx' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-neutral-900/60 border border-neutral-800 rounded-lg p-2.5">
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