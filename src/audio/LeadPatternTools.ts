import {
  CHORD_QUALITY_INTERVALS,
  resolveChordConfig,
} from './SynthPresets';
import type { BuiltinEvent, LeadNote } from '../types/project';

const MIN_MIDI = 36;
const MAX_MIDI = 96;

const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10] as const;
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11] as const;

export type HarmonyMode = 'scale+3' | 'scale-3' | 'fifth+7' | 'oct+1' | 'oct-1';
export type ArpPattern = 'up' | 'down' | 'up-down' | 'oct-jump' | 'euphoric';

function clampMidi(midi: number): number {
  return Math.max(MIN_MIDI, Math.min(MAX_MIDI, Math.round(midi)));
}

function roundBeat3(beat: number): number {
  return Math.round(beat * 1000) / 1000;
}

/** 現在のキー＆スケールに沿ってダイアトニック度数（例: +2 = 3度上）だけ移動 */
export function shiftMidiDiatonic(
  midi: number,
  degreeSteps: number,
  keyRoot: number,
  scale: 'minor' | 'major'
): number {
  const intervals = scale === 'minor' ? MINOR_SCALE : MAJOR_SCALE;
  const rel = midi - keyRoot;
  const baseOct = Math.floor(rel / 12);
  const pc = ((rel % 12) + 12) % 12;

  // 最も近いスケール度数を探す
  let nearestIdx = 0;
  let bestDist = 99;
  for (let i = 0; i < intervals.length; i++) {
    const dist = Math.abs(intervals[i] - pc);
    if (dist < bestDist) {
      bestDist = dist;
      nearestIdx = i;
    }
  }

  const totalIdx = nearestIdx + degreeSteps;
  const octShift = Math.floor(totalIdx / intervals.length);
  const nextIdx =
    ((totalIdx % intervals.length) + intervals.length) % intervals.length;

  return clampMidi(keyRoot + (baseOct + octShift) * 12 + intervals[nextIdx]);
}

/** 対象ノート群からハモリノートを生成 */
export function generateHarmonyNotes(
  sourceNotes: LeadNote[],
  mode: HarmonyMode,
  keyRoot: number,
  scale: 'minor' | 'major'
): LeadNote[] {
  return sourceNotes.map((n) => {
    let targetMidi = n.midi;
    if (mode === 'scale+3') {
      targetMidi = shiftMidiDiatonic(n.midi, 2, keyRoot, scale);
    } else if (mode === 'scale-3') {
      targetMidi = shiftMidiDiatonic(n.midi, -2, keyRoot, scale);
    } else if (mode === 'fifth+7') {
      targetMidi = clampMidi(n.midi + 7);
    } else if (mode === 'oct+1') {
      targetMidi = clampMidi(n.midi + 12);
    } else if (mode === 'oct-1') {
      targetMidi = clampMidi(n.midi - 12);
    }

    return {
      ...n,
      id: crypto.randomUUID(),
      midi: targetMidi,
      velocity: Math.max(0.15, Math.round(n.velocity * 0.88 * 100) / 100),
    };
  });
}

/** 選択ノートを指定グリッドで刻み、パターンに沿ってアルペジオ化 */
export function arpeggiateSelectedNotes(
  sourceNotes: LeadNote[],
  stepBeats: number,
  pattern: ArpPattern,
  keyRoot: number,
  scale: 'minor' | 'major'
): LeadNote[] {
  const result: LeadNote[] = [];
  const safeStep = Math.max(0.125, stepBeats);

  const sorted = [...sourceNotes].sort(
    (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
  );

  for (const n of sorted) {
    // 各ノートの基準和音（ルート, スケール3度上, スケール5度上, +1oct）
    const chordPitches = [
      n.midi,
      shiftMidiDiatonic(n.midi, 2, keyRoot, scale),
      shiftMidiDiatonic(n.midi, 4, keyRoot, scale),
      clampMidi(n.midi + 12),
    ];

    let seq: number[];
    switch (pattern) {
      case 'up':
        seq = [chordPitches[0], chordPitches[1], chordPitches[2], chordPitches[3]];
        break;
      case 'down':
        seq = [chordPitches[3], chordPitches[2], chordPitches[1], chordPitches[0]];
        break;
      case 'up-down':
        seq = [
          chordPitches[0],
          chordPitches[1],
          chordPitches[2],
          chordPitches[3],
          chordPitches[2],
          chordPitches[1],
        ];
        break;
      case 'oct-jump':
        seq = [chordPitches[0], chordPitches[3]];
        break;
      case 'euphoric':
        seq = [
          chordPitches[0],
          chordPitches[2],
          chordPitches[3],
          chordPitches[2],
          chordPitches[1],
          chordPitches[2],
          chordPitches[3],
          chordPitches[1],
        ];
        break;
    }

    const stepsCount = Math.max(1, Math.round(n.durationBeats / safeStep));
    for (let i = 0; i < stepsCount; i++) {
      const startBeat = roundBeat3(n.startBeat + i * safeStep);
      const remaining = n.startBeat + n.durationBeats - startBeat;
      if (remaining <= 0.02) break;
      const dur = roundBeat3(Math.min(safeStep * 0.92, remaining));
      const accent = i % 4 === 0 ? 1.0 : i % 2 === 0 ? 0.88 : 0.76;

      result.push({
        id: crypto.randomUUID(),
        midi: seq[i % seq.length],
        startBeat,
        durationBeats: Math.max(0.0625, dur),
        velocity: Math.max(0.15, Math.min(1.0, Math.round(n.velocity * accent * 100) / 100)),
        slide: false,
      });
    }
  }

  return result;
}

/**
 * Supersaw Chords トラックのコード進行に追従してアルペジオフレーズを自動生成
 * （範囲内に Chords が無い場合は現在の Key/Scale のトニック和音で生成）
 */
export function generateChordArpNotes(options: {
  builtinEvents: BuiltinEvent[];
  startBeat: number;
  endBeat: number;
  stepBeats: number;
  pattern: ArpPattern;
  keyRoot: number;
  scale: 'minor' | 'major';
  baseOctave?: number; // 5 = C5付近
}): LeadNote[] {
  const {
    builtinEvents,
    startBeat,
    endBeat,
    stepBeats,
    pattern,
    keyRoot,
    scale,
    baseOctave = 5,
  } = options;

  const safeStep = Math.max(0.125, stepBeats);
  const baseC = (baseOctave + 1) * 12; // 5 -> 72 (C5)

  interface ChordSpan {
    startBeat: number;
    endBeat: number;
    pitches: number[];
  }

  const spans: ChordSpan[] = [];
  for (const ev of builtinEvents) {
    if (ev.type !== 'supersaw-chords') continue;
    if (ev.startBeat >= endBeat || ev.startBeat + ev.durationBeats <= startBeat) {
      continue;
    }
    const cfg = resolveChordConfig(ev.params);
    if (cfg.chords.length === 0) continue;
    const blocks = Math.ceil(ev.durationBeats / cfg.beatsPerStep);

    for (let b = 0; b < blocks; b++) {
      const s = Math.max(startBeat, ev.startBeat + b * cfg.beatsPerStep);
      const e = Math.min(
        endBeat,
        ev.startBeat + ev.durationBeats,
        ev.startBeat + (b + 1) * cfg.beatsPerStep
      );
      if (e <= s + 0.01) continue;

      const chord = cfg.chords[b % cfg.chords.length];
      const rootPc = (cfg.keyRoot + chord.rootOffset) % 12;
      const intervals =
        CHORD_QUALITY_INTERVALS[chord.quality] ?? CHORD_QUALITY_INTERVALS.min;
      const rootMidi = clampMidi(baseC + rootPc - (rootPc >= 8 ? 12 : 0));
      const pitches = [
        ...intervals.map((iv) => clampMidi(rootMidi + iv)),
        clampMidi(rootMidi + 12),
      ];
      spans.push({ startBeat: s, endBeat: e, pitches });
    }
  }

  // Chords イベントが無い場合のフォールバック（Key/Scale の I 和音）
  if (spans.length === 0) {
    const rootMidi = clampMidi(baseC + keyRoot - (keyRoot >= 8 ? 12 : 0));
    const third = scale === 'minor' ? 3 : 4;
    spans.push({
      startBeat,
      endBeat,
      pitches: [
        rootMidi,
        clampMidi(rootMidi + third),
        clampMidi(rootMidi + 7),
        clampMidi(rootMidi + 12),
      ],
    });
  }

  const notes: LeadNote[] = [];
  for (const span of spans) {
    const p = span.pitches;
    const p0 = p[0];
    const p1 = p[1] ?? p0;
    const p2 = p[2] ?? p1;
    const p3 = p[3] ?? clampMidi(p0 + 12);

    let seq: number[];
    switch (pattern) {
      case 'up':
        seq = [p0, p1, p2, p3];
        break;
      case 'down':
        seq = [p3, p2, p1, p0];
        break;
      case 'up-down':
        seq = [p0, p1, p2, p3, p2, p1];
        break;
      case 'oct-jump':
        seq = [p0, p3, p2, p3];
        break;
      case 'euphoric':
        seq = [p0, p2, p3, p2, p1, p2, p3, p2];
        break;
    }

    const count = Math.max(1, Math.floor((span.endBeat - span.startBeat + 0.001) / safeStep));
    for (let i = 0; i < count; i++) {
      const b = roundBeat3(span.startBeat + i * safeStep);
      if (b >= span.endBeat - 0.01) break;
      const dur = roundBeat3(Math.min(safeStep * 0.88, span.endBeat - b));
      const vel = i % 4 === 0 ? 0.95 : i % 2 === 0 ? 0.82 : 0.72;
      notes.push({
        id: crypto.randomUUID(),
        midi: seq[i % seq.length],
        startBeat: b,
        durationBeats: Math.max(0.0625, dur),
        velocity: vel,
        slide: false,
      });
    }
  }

  return notes;
}