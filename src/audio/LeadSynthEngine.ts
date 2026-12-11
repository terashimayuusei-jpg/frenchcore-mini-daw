import type {
  LeadDriveMode,
  LeadFilterPoint,
  LeadNote,
  LeadPitchBendPoint,
  LeadSynthParams,
  LeadTrack,
} from '../types/project';
import type { ScheduleOptions } from './RenderGraph';

export interface LeadPresetDef {
  id: string;
  name: string;
  category: 'Euphoric' | 'Hard' | 'Anime' | 'Pluck/Acid';
  color: string;
  params: LeadSynthParams;
}

export const LEAD_PRESETS: readonly LeadPresetDef[] = [
  {
    id: 'euphoric-supersaw',
    name: 'Euphoric Supersaw',
    category: 'Euphoric',
    color: '#38bdf8',
    params: {
      presetId: 'euphoric-supersaw',
      waveform: 'sawtooth',
      unisonVoices: 7,
      detuneCents: 26,
      stereoWidth: 0.88,
      subOctaveMix: 0.25,
      highOctaveMix: 0.35,
      noiseMix: 0.14,
      filterType: 'lowpass',
      cutoffHz: 11500,
      resonance: 1.2,
      filterEnvAmount: 3500,
      filterEnvDecayMs: 180,
      attackMs: 5,
      decayMs: 220,
      sustain: 0.85,
      releaseMs: 140,
      monophonic: true,
      glideMs: 28,
      pitchEnvSemitones: 0,
      pitchEnvDecayMs: 20,
      vibratoDepthCents: 16,
      vibratoRateHz: 5.5,
      vibratoDelayMs: 160,
      driveMode: 'soft',
      driveAmount: 0.28,
      toneEqDb: 3.5,
      delayMix: 0.26,
      delayDivision: '3/16',
      delayFeedback: 0.42,
      reverbMix: 0.42,
      reverbDecaySec: 2.6,
      reverbDucking: 0.72,
    },
  },
  {
    id: 'frenchcore-anthem',
    name: 'Frenchcore Anthem',
    category: 'Hard',
    color: '#f43f5e',
    params: {
      presetId: 'frenchcore-anthem',
      waveform: 'sawtooth',
      unisonVoices: 7,
      detuneCents: 32,
      stereoWidth: 0.92,
      subOctaveMix: 0.3,
      highOctaveMix: 0.28,
      noiseMix: 0.22,
      filterType: 'lowpass',
      cutoffHz: 13000,
      resonance: 2.4,
      filterEnvAmount: 4200,
      filterEnvDecayMs: 95,
      attackMs: 2,
      decayMs: 150,
      sustain: 0.9,
      releaseMs: 95,
      monophonic: true,
      glideMs: 22,
      pitchEnvSemitones: 2,
      pitchEnvDecayMs: 16,
      vibratoDepthCents: 12,
      vibratoRateHz: 6.2,
      vibratoDelayMs: 120,
      driveMode: 'hard',
      driveAmount: 0.58,
      toneEqDb: 5.5,
      delayMix: 0.22,
      delayDivision: '1/8',
      delayFeedback: 0.36,
      reverbMix: 0.36,
      reverbDecaySec: 2.1,
      reverbDucking: 0.8,
    },
  },
  {
    id: 'anime-sparkle',
    name: 'Anime Sparkle',
    category: 'Anime',
    color: '#f472b6',
    params: {
      presetId: 'anime-sparkle',
      waveform: 'square',
      unisonVoices: 5,
      detuneCents: 15,
      stereoWidth: 0.75,
      subOctaveMix: 0.12,
      highOctaveMix: 0.48,
      noiseMix: 0.08,
      filterType: 'lowpass',
      cutoffHz: 10500,
      resonance: 1.6,
      filterEnvAmount: 5500,
      filterEnvDecayMs: 140,
      attackMs: 3,
      decayMs: 240,
      sustain: 0.78,
      releaseMs: 125,
      monophonic: true,
      glideMs: 18,
      pitchEnvSemitones: 0,
      pitchEnvDecayMs: 18,
      vibratoDepthCents: 22,
      vibratoRateHz: 6.0,
      vibratoDelayMs: 140,
      driveMode: 'soft',
      driveAmount: 0.2,
      toneEqDb: 4.0,
      delayMix: 0.28,
      delayDivision: '3/16',
      delayFeedback: 0.38,
      reverbMix: 0.34,
      reverbDecaySec: 1.9,
      reverbDucking: 0.65,
    },
  },
  {
    id: 'anime-8bit',
    name: 'Anime 8bit / Chip',
    category: 'Anime',
    color: '#fbbf24',
    params: {
      presetId: 'anime-8bit',
      waveform: 'square',
      unisonVoices: 1,
      detuneCents: 6,
      stereoWidth: 0.2,
      subOctaveMix: 0.0,
      highOctaveMix: 0.2,
      noiseMix: 0.02,
      filterType: 'lowpass',
      cutoffHz: 14500,
      resonance: 0.9,
      filterEnvAmount: 1800,
      filterEnvDecayMs: 70,
      attackMs: 1,
      decayMs: 180,
      sustain: 0.75,
      releaseMs: 45,
      monophonic: true,
      glideMs: 12,
      pitchEnvSemitones: 1,
      pitchEnvDecayMs: 12,
      vibratoDepthCents: 28,
      vibratoRateHz: 7.2,
      vibratoDelayMs: 110,
      driveMode: 'hard',
      driveAmount: 0.18,
      toneEqDb: 2.0,
      delayMix: 0.22,
      delayDivision: '1/8',
      delayFeedback: 0.32,
      reverbMix: 0.16,
      reverbDecaySec: 1.1,
      reverbDucking: 0.5,
    },
  },
  {
    id: 'hard-screamer',
    name: 'Hard Screamer',
    category: 'Hard',
    color: '#fb923c',
    params: {
      presetId: 'hard-screamer',
      waveform: 'sawtooth',
      unisonVoices: 5,
      detuneCents: 42,
      stereoWidth: 0.85,
      subOctaveMix: 0.18,
      highOctaveMix: 0.15,
      noiseMix: 0.3,
      filterType: 'lowpass',
      cutoffHz: 5200,
      resonance: 7.5,
      filterEnvAmount: 7800,
      filterEnvDecayMs: 130,
      attackMs: 2,
      decayMs: 180,
      sustain: 0.92,
      releaseMs: 85,
      monophonic: true,
      glideMs: 48,
      pitchEnvSemitones: 5,
      pitchEnvDecayMs: 32,
      vibratoDepthCents: 24,
      vibratoRateHz: 6.8,
      vibratoDelayMs: 90,
      driveMode: 'scream',
      driveAmount: 0.86,
      toneEqDb: 7.5,
      delayMix: 0.18,
      delayDivision: '1/8',
      delayFeedback: 0.3,
      reverbMix: 0.32,
      reverbDecaySec: 1.8,
      reverbDucking: 0.85,
    },
  },
  {
    id: 'raw-fold-screech',
    name: 'Raw Fold Screech',
    category: 'Hard',
    color: '#ef4444',
    params: {
      presetId: 'raw-fold-screech',
      waveform: 'sawtooth',
      unisonVoices: 3,
      detuneCents: 48,
      stereoWidth: 0.78,
      subOctaveMix: 0.1,
      highOctaveMix: 0.0,
      noiseMix: 0.35,
      filterType: 'bandpass',
      cutoffHz: 2200,
      resonance: 5.5,
      filterEnvAmount: 4200,
      filterEnvDecayMs: 160,
      attackMs: 2,
      decayMs: 220,
      sustain: 0.88,
      releaseMs: 70,
      monophonic: true,
      glideMs: 55,
      pitchEnvSemitones: 9,
      pitchEnvDecayMs: 55,
      vibratoDepthCents: 35,
      vibratoRateHz: 7.5,
      vibratoDelayMs: 60,
      driveMode: 'fold',
      driveAmount: 0.92,
      toneEqDb: 6.0,
      delayMix: 0.15,
      delayDivision: '1/8',
      delayFeedback: 0.28,
      reverbMix: 0.28,
      reverbDecaySec: 1.6,
      reverbDucking: 0.88,
    },
  },
  {
    id: 'euphoric-pluck',
    name: 'Euphoric Pluck',
    category: 'Pluck/Acid',
    color: '#2dd4bf',
    params: {
      presetId: 'euphoric-pluck',
      waveform: 'sawtooth',
      unisonVoices: 5,
      detuneCents: 20,
      stereoWidth: 0.82,
      subOctaveMix: 0.15,
      highOctaveMix: 0.25,
      noiseMix: 0.1,
      filterType: 'lowpass',
      cutoffHz: 950,
      resonance: 2.2,
      filterEnvAmount: 9500,
      filterEnvDecayMs: 135,
      attackMs: 2,
      decayMs: 170,
      sustain: 0.12,
      releaseMs: 140,
      monophonic: false,
      glideMs: 0,
      pitchEnvSemitones: 0,
      pitchEnvDecayMs: 15,
      vibratoDepthCents: 0,
      vibratoRateHz: 5.0,
      vibratoDelayMs: 200,
      driveMode: 'soft',
      driveAmount: 0.15,
      toneEqDb: 3.0,
      delayMix: 0.42,
      delayDivision: '3/16',
      delayFeedback: 0.52,
      reverbMix: 0.38,
      reverbDecaySec: 2.4,
      reverbDucking: 0.55,
    },
  },
  {
    id: 'acid-303',
    name: 'Acid 303 Lead',
    category: 'Pluck/Acid',
    color: '#a3e635',
    params: {
      presetId: 'acid-303',
      waveform: 'sawtooth',
      unisonVoices: 1,
      detuneCents: 0,
      stereoWidth: 0.0,
      subOctaveMix: 0.0,
      highOctaveMix: 0.0,
      noiseMix: 0.0,
      filterType: 'lowpass',
      cutoffHz: 620,
      resonance: 12.5,
      filterEnvAmount: 6800,
      filterEnvDecayMs: 165,
      attackMs: 2,
      decayMs: 190,
      sustain: 0.35,
      releaseMs: 60,
      monophonic: true,
      glideMs: 42,
      pitchEnvSemitones: 0,
      pitchEnvDecayMs: 15,
      vibratoDepthCents: 0,
      vibratoRateHz: 5.0,
      vibratoDelayMs: 200,
      driveMode: 'hard',
      driveAmount: 0.68,
      toneEqDb: 2.5,
      delayMix: 0.32,
      delayDivision: '3/16',
      delayFeedback: 0.46,
      reverbMix: 0.22,
      reverbDecaySec: 1.4,
      reverbDucking: 0.6,
    },
  },
];

export function createDefaultLeadParams(): LeadSynthParams {
  return { ...LEAD_PRESETS[0].params };
}

export function createDefaultLeadTrack(): LeadTrack {
  return {
    volume: 0.85,
    muted: false,
    solo: false,
    duckingAmount: 0.55,
    keyRoot: 9, // A
    scale: 'minor',
    params: createDefaultLeadParams(),
    notes: [],
    pitchBendAutomation: [],
    filterAutomationEnabled: false,
    filterAutomation: [],
  };
}

/** 既存プロジェクトデータに leadTrack や Phase 2 フィールドが無い場合の後方互換リゾルバ */
export function resolveLeadTrack(raw?: Partial<LeadTrack>): LeadTrack {
  const def = createDefaultLeadTrack();
  if (!raw) return def;
  return {
    volume: typeof raw.volume === 'number' ? raw.volume : def.volume,
    muted: Boolean(raw.muted),
    solo: Boolean(raw.solo),
    duckingAmount:
      typeof raw.duckingAmount === 'number' ? raw.duckingAmount : def.duckingAmount,
    keyRoot:
      typeof raw.keyRoot === 'number' ? ((Math.round(raw.keyRoot) % 12) + 12) % 12 : def.keyRoot,
    scale: raw.scale === 'major' ? 'major' : 'minor',
    params: {
      ...def.params,
      ...(raw.params ?? {}),
    },
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    pitchBendAutomation: Array.isArray(raw.pitchBendAutomation)
      ? raw.pitchBendAutomation
      : [],
    filterAutomationEnabled: Boolean(raw.filterAutomationEnabled),
    filterAutomation: Array.isArray(raw.filterAutomation)
      ? raw.filterAutomation
      : [],
  };
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clampFreq(hz: number): number {
  return Math.max(40, Math.min(19500, hz));
}

/** 任意拍におけるオートメーション値の線形補間 */
function sampleLinearPoints<T extends { beat: number }>(
  points: T[],
  beat: number,
  getValue: (p: T) => number,
  defaultValue: number
): number {
  if (points.length === 0) return defaultValue;
  if (beat <= points[0].beat) return getValue(points[0]);
  const last = points[points.length - 1];
  if (beat >= last.beat) return getValue(last);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (beat >= a.beat && beat <= b.beat) {
      const span = b.beat - a.beat;
      if (span <= 0.0001) return getValue(b);
      const t = (beat - a.beat) / span;
      return getValue(a) + (getValue(b) - getValue(a)) * t;
    }
  }
  return defaultValue;
}

/** 任意拍におけるカットオフ周波数の対数補間 */
function sampleLogFreqPoints(
  points: LeadFilterPoint[],
  beat: number,
  defaultHz: number
): number {
  if (points.length === 0) return clampFreq(defaultHz);
  if (beat <= points[0].beat) return clampFreq(points[0].cutoffHz);
  const last = points[points.length - 1];
  if (beat >= last.beat) return clampFreq(last.cutoffHz);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (beat >= a.beat && beat <= b.beat) {
      const span = b.beat - a.beat;
      if (span <= 0.0001) return clampFreq(b.cutoffHz);
      const t = (beat - a.beat) / span;
      const logA = Math.log2(clampFreq(a.cutoffHz));
      const logB = Math.log2(clampFreq(b.cutoffHz));
      return clampFreq(Math.pow(2, logA + (logB - logA) * t));
    }
  }
  return clampFreq(defaultHz);
}

// --- 歪みウェーブシェイパー生成 ---
function createDriveCurve(
  mode: LeadDriveMode,
  amount: number
): Float32Array<ArrayBuffer> {
  const samples = 4096;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const amt = Math.max(0, Math.min(1, amount));

  if (amt <= 0.005) {
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / samples - 1;
    }
    return curve;
  }

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    if (mode === 'soft') {
      const k = 1 + amt * 9;
      curve[i] = Math.tanh(x * k) / Math.tanh(k);
    } else if (mode === 'hard') {
      const k = 1 + amt * 14;
      const y = x * k;
      curve[i] = Math.max(-1, Math.min(1, y * 0.7 + Math.tanh(y) * 0.3));
    } else if (mode === 'scream') {
      const k = 1 + amt * 22;
      const biased = x + amt * 0.24;
      const shaped = Math.tanh(biased * k) - Math.tanh(amt * 0.24 * k) * 0.65;
      curve[i] = Math.max(-1, Math.min(1, shaped * 1.15));
    } else {
      const k = 1 + amt * 7.5;
      const folded = Math.sin(x * k * Math.PI * 0.72);
      curve[i] = Math.tanh(folded * (1.2 + amt * 2.5));
    }
  }
  return curve;
}

// --- ノイズ＆ステレオリバーブIRキャッシュ ---
const leadNoiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const leadReverbIrCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function getLeadNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = leadNoiseCache.get(ctx);
  if (cached) return cached;
  const length = Math.floor(ctx.sampleRate * 3);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      d[i] = Math.random() * 2 - 1;
    }
  }
  leadNoiseCache.set(ctx, buffer);
  return buffer;
}

function getReverbImpulseBuffer(ctx: BaseAudioContext, decaySec: number): AudioBuffer {
  const clampedDecay = Math.max(0.5, Math.min(4.5, decaySec));
  const key = clampedDecay.toFixed(1);
  let map = leadReverbIrCache.get(ctx);
  if (!map) {
    map = new Map();
    leadReverbIrCache.set(ctx, map);
  }
  const cached = map.get(key);
  if (cached) return cached;

  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * clampedDecay);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const preDelaySamples = Math.floor(sampleRate * 0.016);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    const damp = ch === 0 ? 0.34 : 0.38;
    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }
      const t = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      const env = Math.pow(1 - t, 2.7);
      const white = Math.random() * 2 - 1;
      lp += damp * (white - lp);
      data[i] = lp * env;
    }
  }
  map.set(key, buffer);
  return buffer;
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + 0.025) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push([curr[0], curr[1]]);
    }
  }
  return merged;
}

/** 単一ボイス（1ノート分）のオシレーター＋フィルター＋ADSR＋グライド＋ビブラート＋ピッチベンド接続 */
function scheduleLeadVoice(
  ctx: BaseAudioContext,
  note: LeadNote,
  prevNote: LeadNote | null,
  params: LeadSynthParams,
  destination: AudioNode,
  pitchBendNode: AudioNode | null,
  when: number,
  holdDurSec: number,
  stopLimitSec: number,
  sources: AudioScheduledSourceNode[]
): void {
  const targetFreq = midiToFreq(note.midi);
  const attackSec = Math.max(0.001, params.attackMs / 1000);
  const decaySec = Math.max(0.015, params.decayMs / 1000);
  const releaseSec = Math.max(0.012, params.releaseMs / 1000);
  const sustain = Math.max(0.001, Math.min(1, params.sustain));
  const velocity = Math.max(0.08, Math.min(1.0, note.velocity));

  const noteOffTime = when + Math.max(0.015, holdDurSec);
  const envEndTime = Math.min(stopLimitSec, noteOffTime + releaseSec);
  if (envEndTime <= when + 0.005) return;

  // --- 1. Voice Filter + Filter Envelope ---
  const filter = ctx.createBiquadFilter();
  filter.type = params.filterType;
  filter.Q.value = Math.max(0.5, Math.min(18, params.resonance));

  const baseCut = clampFreq(params.cutoffHz);
  const peakCut = clampFreq(baseCut + params.filterEnvAmount);
  const fDecaySec = Math.max(0.015, params.filterEnvDecayMs / 1000);

  filter.frequency.setValueAtTime(peakCut, when);
  if (Math.abs(peakCut - baseCut) > 5) {
    filter.frequency.exponentialRampToValueAtTime(
      baseCut,
      Math.min(envEndTime, when + fDecaySec)
    );
  }

  // --- 2. Voice Amp Envelope (ADSR) ---
  const ampGain = ctx.createGain();
  const normScale =
    (velocity * 0.42) /
    Math.sqrt(
      Math.max(
        1,
        params.unisonVoices +
          (params.subOctaveMix > 0.02 ? 1 : 0) +
          (params.highOctaveMix > 0.02 ? 1 : 0)
      )
    );

  const atkEnd = Math.min(noteOffTime, when + attackSec);
  const decEnd = Math.min(noteOffTime, atkEnd + decaySec);
  const sustainLevel = Math.max(0.0002, normScale * sustain);

  ampGain.gain.setValueAtTime(0.0001, when);
  ampGain.gain.linearRampToValueAtTime(normScale, atkEnd);
  if (decEnd > atkEnd + 0.001) {
    ampGain.gain.exponentialRampToValueAtTime(sustainLevel, decEnd);
  }
  if (noteOffTime > decEnd + 0.001) {
    ampGain.gain.setValueAtTime(sustainLevel, noteOffTime);
  }
  ampGain.gain.exponentialRampToValueAtTime(
    0.0001,
    Math.max(noteOffTime + 0.005, envEndTime)
  );

  filter.connect(ampGain);
  ampGain.connect(destination);

  // --- 3. Pitch Trajectory (Glide / Slide / Pitch Attack) ---
  const shouldGlide =
    (params.glideMs > 1 && prevNote !== null && prevNote.midi !== note.midi) ||
    Boolean(note.slide);
  let startFreq = targetFreq;
  let glideSec = 0;

  if (shouldGlide) {
    if (prevNote && prevNote.midi !== note.midi) {
      startFreq = midiToFreq(prevNote.midi);
      glideSec = Math.min(
        holdDurSec * 0.85,
        Math.max(
          0.015,
          (note.slide ? Math.max(params.glideMs, 75) : params.glideMs) / 1000
        )
      );
    } else if (note.slide) {
      startFreq = midiToFreq(note.midi - 2);
      glideSec = Math.min(holdDurSec * 0.6, Math.max(0.035, params.glideMs / 1000));
    }
  }

  const hasPitchAttack = Math.abs(params.pitchEnvSemitones) >= 0.25;
  const pitchAtkFreq = targetFreq * Math.pow(2, params.pitchEnvSemitones / 12);
  const pitchAtkSec = Math.min(
    holdDurSec * 0.7,
    Math.max(0.005, params.pitchEnvDecayMs / 1000)
  );

  // --- 4. Vibrato LFO (ディレイ付き) ---
  let vibGain: GainNode | null = null;
  if (params.vibratoDepthCents > 0.5 && holdDurSec > 0.08) {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = Math.max(1.5, Math.min(12, params.vibratoRateHz));

    vibGain = ctx.createGain();
    const vibDelaySec = Math.max(0, params.vibratoDelayMs / 1000);
    const vibStart = when + vibDelaySec;
    vibGain.gain.setValueAtTime(0, when);
    if (vibStart < envEndTime) {
      vibGain.gain.setValueAtTime(0, vibStart);
      vibGain.gain.linearRampToValueAtTime(
        params.vibratoDepthCents,
        Math.min(envEndTime, vibStart + 0.14)
      );
    }

    lfo.connect(vibGain);
    lfo.start(when);
    lfo.stop(envEndTime + 0.02);
    sources.push(lfo);
  }

  const applyPitchToOsc = (osc: OscillatorNode, freqMul: number) => {
    const fTarget = clampFreq(targetFreq * freqMul);
    if (glideSec > 0.004) {
      const fStart = clampFreq(startFreq * freqMul);
      osc.frequency.setValueAtTime(fStart, when);
      osc.frequency.exponentialRampToValueAtTime(fTarget, when + glideSec);
    } else if (hasPitchAttack) {
      const fAtk = clampFreq(pitchAtkFreq * freqMul);
      osc.frequency.setValueAtTime(fAtk, when);
      osc.frequency.exponentialRampToValueAtTime(fTarget, when + pitchAtkSec);
    } else {
      osc.frequency.setValueAtTime(fTarget, when);
    }
    if (vibGain) {
      vibGain.connect(osc.detune);
    }
    if (pitchBendNode) {
      pitchBendNode.connect(osc.detune);
    }
  };

  // --- 5. Main Unison Oscillators ---
  const voices = params.unisonVoices;
  for (let v = 0; v < voices; v++) {
    const norm = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1;
    const osc = ctx.createOscillator();
    osc.type = params.waveform;
    osc.detune.value = norm * params.detuneCents;
    applyPitchToOsc(osc, 1.0);

    if (
      voices > 1 &&
      params.stereoWidth > 0.01 &&
      typeof ctx.createStereoPanner === 'function'
    ) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, norm * params.stereoWidth));
      osc.connect(panner);
      panner.connect(filter);
    } else {
      osc.connect(filter);
    }

    osc.start(when);
    osc.stop(envEndTime + 0.015);
    sources.push(osc);
  }

  // --- 6. Sub Octave Layer (-1oct) ---
  if (params.subOctaveMix > 0.02) {
    const subOsc = ctx.createOscillator();
    subOsc.type = params.waveform === 'square' ? 'square' : 'sawtooth';
    applyPitchToOsc(subOsc, 0.5);

    const subGain = ctx.createGain();
    subGain.gain.value = params.subOctaveMix * 0.75;
    subOsc.connect(subGain);
    subGain.connect(filter);
    subOsc.start(when);
    subOsc.stop(envEndTime + 0.015);
    sources.push(subOsc);
  }

  // --- 7. High Octave Layer (+1oct) ---
  if (params.highOctaveMix > 0.02) {
    const hiVoices = voices >= 3 ? 2 : 1;
    for (let h = 0; h < hiVoices; h++) {
      const hiOsc = ctx.createOscillator();
      hiOsc.type = params.waveform;
      const hiSign = hiVoices === 2 ? (h === 0 ? -1 : 1) : 0;
      hiOsc.detune.value = hiSign * Math.max(8, params.detuneCents * 0.6);
      applyPitchToOsc(hiOsc, 2.0);

      const hiGain = ctx.createGain();
      hiGain.gain.value = (params.highOctaveMix * 0.52) / hiVoices;

      if (hiVoices === 2 && typeof ctx.createStereoPanner === 'function') {
        const pan = ctx.createStereoPanner();
        pan.pan.value = hiSign * params.stereoWidth * 0.7;
        hiOsc.connect(hiGain);
        hiGain.connect(pan);
        pan.connect(filter);
      } else {
        hiOsc.connect(hiGain);
        hiGain.connect(filter);
      }

      hiOsc.start(when);
      hiOsc.stop(envEndTime + 0.015);
      sources.push(hiOsc);
    }
  }

  // --- 8. Air Noise Layer ---
  if (params.noiseMix > 0.015) {
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = getLeadNoiseBuffer(ctx);
    noiseSrc.loop = true;

    const noiseHpf = ctx.createBiquadFilter();
    noiseHpf.type = 'highpass';
    noiseHpf.frequency.value = 3400;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = params.noiseMix * 0.42;

    noiseSrc.connect(noiseHpf);
    noiseHpf.connect(noiseGain);
    noiseGain.connect(filter);

    noiseSrc.start(when, (note.startBeat * 0.23) % 2.4);
    noiseSrc.stop(envEndTime + 0.015);
    sources.push(noiseSrc);
  }
}

/**
 * Lead Synth トラック全体のスケジューリング（Phase 2: Pitch Bend & Filter Automation 対応）
 */
export function scheduleLeadTrack(
  ctx: BaseAudioContext,
  track: LeadTrack,
  destination: AudioNode,
  bpm: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[]
): void {
  const { startBeat, endBeat, baseTime } = options;
  if (track.notes.length === 0) return;

  const params = track.params;
  const secPerBeat = 60 / bpm;
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const releaseSec = Math.max(0.015, params.releaseMs / 1000);
  const tailBeats =
    (releaseSec + Math.max(params.reverbDecaySec, 1.5)) / secPerBeat;

  const sortedNotes = [...track.notes].sort((a, b) =>
    a.startBeat !== b.startBeat ? a.startBeat - b.startBeat : a.midi - b.midi
  );

  const activeNotes = sortedNotes.filter(
    (n) => n.startBeat < endBeat && n.startBeat + n.durationBeats + tailBeats > startBeat
  );
  if (activeNotes.length === 0) return;

  // --- Phase 2: Pitch Bend オートメーション（ConstantSource -> 全オシレーターの detune へ加算） ---
  let pitchBendSource: ConstantSourceNode | null = null;
  const bendPoints: LeadPitchBendPoint[] = [...(track.pitchBendAutomation ?? [])].sort(
    (a, b) => a.beat - b.beat
  );
  const hasActivePitchBend =
    bendPoints.length > 0 && bendPoints.some((p) => Math.abs(p.semitones) > 0.01);

  if (hasActivePitchBend && typeof ctx.createConstantSource === 'function') {
    pitchBendSource = ctx.createConstantSource();
    const startSt = sampleLinearPoints(bendPoints, startBeat, (p) => p.semitones, 0);
    pitchBendSource.offset.setValueAtTime(startSt * 100, baseTime);

    for (const pt of bendPoints) {
      if (pt.beat <= startBeat) continue;
      if (pt.beat >= endBeat) break;
      const t = baseTime + (pt.beat - startBeat) * secPerBeat;
      pitchBendSource.offset.linearRampToValueAtTime(pt.semitones * 100, t);
    }

    const endSt = sampleLinearPoints(bendPoints, endBeat, (p) => p.semitones, 0);
    pitchBendSource.offset.linearRampToValueAtTime(endSt * 100, rangeEndTime);

    pitchBendSource.start(baseTime);
    pitchBendSource.stop(rangeEndTime + 0.1);
    sources.push(pitchBendSource);
  }

  // --- トラック共通FXバス構築 ---
  const voiceBus = ctx.createGain();
  voiceBus.gain.value = 1.0;

  const subCleanHpf = ctx.createBiquadFilter();
  subCleanHpf.type = 'highpass';
  subCleanHpf.frequency.value = 135;

  const shaper = ctx.createWaveShaper();
  shaper.curve = createDriveCurve(params.driveMode, params.driveAmount);
  shaper.oversample = params.driveAmount > 0.1 ? '2x' : 'none';

  const driveComp = ctx.createGain();
  driveComp.gain.value = 1 / (1 + params.driveAmount * 0.35);

  const presenceEq = ctx.createBiquadFilter();
  presenceEq.type = 'peaking';
  presenceEq.frequency.value = 3200;
  presenceEq.Q.value = 1.1;
  presenceEq.gain.value = params.toneEqDb;

  voiceBus.connect(subCleanHpf);
  subCleanHpf.connect(shaper);
  shaper.connect(driveComp);
  driveComp.connect(presenceEq);

  // --- Phase 2: Filter Cutoff オートメーション（ビルドアップ／ブレイク用マスターLPF） ---
  let postToneNode: AudioNode = presenceEq;
  const filterPoints: LeadFilterPoint[] = [...(track.filterAutomation ?? [])].sort(
    (a, b) => a.beat - b.beat
  );
  if (track.filterAutomationEnabled && filterPoints.length > 0) {
    const autoLpf = ctx.createBiquadFilter();
    autoLpf.type = 'lowpass';
    autoLpf.Q.value = 1.35;

    const startHz = sampleLogFreqPoints(filterPoints, startBeat, 18000);
    autoLpf.frequency.setValueAtTime(startHz, baseTime);

    for (const pt of filterPoints) {
      if (pt.beat <= startBeat) continue;
      if (pt.beat >= endBeat) break;
      const t = baseTime + (pt.beat - startBeat) * secPerBeat;
      autoLpf.frequency.exponentialRampToValueAtTime(clampFreq(pt.cutoffHz), t);
    }

    const endHz = sampleLogFreqPoints(filterPoints, endBeat, 18000);
    autoLpf.frequency.exponentialRampToValueAtTime(endHz, rangeEndTime);

    presenceEq.connect(autoLpf);
    postToneNode = autoLpf;
  }

  // Dry出力
  const dryGain = ctx.createGain();
  dryGain.gain.value = 1.0;
  postToneNode.connect(dryGain);
  dryGain.connect(destination);

  // BPM同期ピンポンディレイ
  if (params.delayMix > 0.01) {
    const divMult =
      params.delayDivision === '1/8' ? 0.5 : params.delayDivision === '3/16' ? 0.75 : 1.0;
    const delaySec = Math.max(0.04, Math.min(1.5, secPerBeat * divMult));
    const fb = Math.max(0, Math.min(0.78, params.delayFeedback));

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'bandpass';
    delayFilter.frequency.value = 1850;
    delayFilter.Q.value = 0.55;

    const delayL = ctx.createDelay(2.0);
    delayL.delayTime.value = delaySec;

    const delayR = ctx.createDelay(2.0);
    delayR.delayTime.value = delaySec;

    const fbL = ctx.createGain();
    fbL.gain.value = fb;
    const fbR = ctx.createGain();
    fbR.gain.value = fb;

    const delayWet = ctx.createGain();
    delayWet.gain.value = params.delayMix * 0.85;

    postToneNode.connect(delayFilter);
    delayFilter.connect(delayL);
    delayL.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayL);

    if (typeof ctx.createStereoPanner === 'function') {
      const panL = ctx.createStereoPanner();
      panL.pan.value = -0.78;
      const panR = ctx.createStereoPanner();
      panR.pan.value = 0.78;
      delayL.connect(panL);
      delayR.connect(panR);
      panL.connect(delayWet);
      panR.connect(delayWet);
    } else {
      delayL.connect(delayWet);
      delayR.connect(delayWet);
    }
    delayWet.connect(destination);
  }

  // ダッキング付きステレオリバーブ
  let reverbDuckGain: GainNode | null = null;
  if (params.reverbMix > 0.01) {
    const revHpf = ctx.createBiquadFilter();
    revHpf.type = 'highpass';
    revHpf.frequency.value = 320;

    const convolver = ctx.createConvolver();
    convolver.buffer = getReverbImpulseBuffer(ctx, params.reverbDecaySec);

    reverbDuckGain = ctx.createGain();
    reverbDuckGain.gain.setValueAtTime(1.0, baseTime);

    const revWet = ctx.createGain();
    revWet.gain.value = params.reverbMix * 0.9;

    postToneNode.connect(revHpf);
    revHpf.connect(convolver);
    convolver.connect(reverbDuckGain);
    reverbDuckGain.connect(revWet);
    revWet.connect(destination);
  }

  // --- 各ノートのスケジューリング ---
  const soundingIntervals: Array<[number, number]> = [];

  for (let i = 0; i < sortedNotes.length; i++) {
    const note = sortedNotes[i];
    const nextNote = sortedNotes[i + 1] ?? null;
    const prevNote = i > 0 ? sortedNotes[i - 1] : null;

    if (note.startBeat >= endBeat) break;
    const noteEndBeat = note.startBeat + note.durationBeats;
    if (noteEndBeat + releaseSec / secPerBeat <= startBeat) continue;

    const rawWhen = baseTime + (note.startBeat - startBeat) * secPerBeat;
    const rawEnd = baseTime + (noteEndBeat - startBeat) * secPerBeat;
    if (rawEnd <= baseTime + 0.005) continue;

    const when = Math.max(baseTime, rawWhen);
    let effectiveEnd = Math.min(rangeEndTime, rawEnd);

    if (params.monophonic && nextNote && nextNote.startBeat > note.startBeat + 0.001) {
      const nextStartTime = baseTime + (nextNote.startBeat - startBeat) * secPerBeat;
      if (effectiveEnd > nextStartTime) {
        effectiveEnd = Math.max(when + 0.015, nextStartTime);
      }
    }

    const holdDurSec = Math.max(0.015, effectiveEnd - when);
    const stopLimit =
      params.monophonic && nextNote && nextNote.startBeat > note.startBeat + 0.001
        ? Math.min(
            rangeEndTime,
            Math.max(
              effectiveEnd + 0.02,
              baseTime + (nextNote.startBeat - startBeat) * secPerBeat + 0.03
            )
          )
        : rangeEndTime;

    const glidePrev =
      prevNote && note.startBeat - (prevNote.startBeat + prevNote.durationBeats) <= 0.75
        ? prevNote
        : null;

    scheduleLeadVoice(
      ctx,
      note,
      glidePrev,
      params,
      voiceBus,
      pitchBendSource,
      when,
      holdDurSec,
      stopLimit,
      sources
    );

    soundingIntervals.push([when, effectiveEnd]);
  }

  // --- ダッキングリバーブのエンベロープ適用 ---
  if (reverbDuckGain && params.reverbDucking > 0.02 && soundingIntervals.length > 0) {
    const merged = mergeIntervals(soundingIntervals);
    const duckMin = Math.max(0.05, 1.0 - params.reverbDucking);
    const duckAttack = 0.012;
    const duckRelease = 0.11;
    let lastT = baseTime;

    for (let i = 0; i < merged.length; i++) {
      const [s, e] = merged[i];
      const nextS = merged[i + 1]?.[0];
      const tDownStart = Math.max(lastT, s);
      const tDownEnd = Math.min(e, tDownStart + duckAttack);

      reverbDuckGain.gain.setValueAtTime(
        i === 0 && s <= baseTime + 0.002 ? duckMin : 1.0,
        tDownStart
      );
      if (tDownEnd > tDownStart + 0.001) {
        reverbDuckGain.gain.linearRampToValueAtTime(duckMin, tDownEnd);
      }
      if (e > tDownEnd + 0.001) {
        reverbDuckGain.gain.setValueAtTime(duckMin, e);
      }

      const maxUp = nextS !== undefined ? Math.max(e + 0.005, nextS - 0.005) : rangeEndTime;
      const tUpEnd = Math.min(maxUp, e + duckRelease);
      if (tUpEnd > e + 0.002) {
        reverbDuckGain.gain.linearRampToValueAtTime(1.0, tUpEnd);
        lastT = tUpEnd;
      } else {
        lastT = e;
      }
    }
  }
}

/**
 * 鍵盤クリック・ノート配置時のリアルタイム単音試聴
 */
export function previewLeadNote(
  ctx: AudioContext,
  midi: number,
  params: LeadSynthParams,
  volume = 0.85,
  holdSec = 0.24
): void {
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  const now = ctx.currentTime + 0.006;
  const relSec = Math.max(0.03, Math.min(0.45, params.releaseMs / 1000));
  const stopLimit = now + holdSec + relSec + 0.05;

  const outGain = ctx.createGain();
  outGain.gain.value = Math.max(0.05, Math.min(1.5, volume));

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 135;

  const shaper = ctx.createWaveShaper();
  shaper.curve = createDriveCurve(params.driveMode, params.driveAmount);

  const driveComp = ctx.createGain();
  driveComp.gain.value = 1 / (1 + params.driveAmount * 0.35);

  const eq = ctx.createBiquadFilter();
  eq.type = 'peaking';
  eq.frequency.value = 3200;
  eq.Q.value = 1.1;
  eq.gain.value = params.toneEqDb;

  hpf.connect(shaper);
  shaper.connect(driveComp);
  driveComp.connect(eq);
  eq.connect(outGain);
  outGain.connect(ctx.destination);

  if (params.reverbMix > 0.05) {
    const conv = ctx.createConvolver();
    conv.buffer = getReverbImpulseBuffer(ctx, Math.min(1.6, params.reverbDecaySec));
    const wet = ctx.createGain();
    wet.gain.value = params.reverbMix * 0.45;
    eq.connect(conv);
    conv.connect(wet);
    wet.connect(outGain);
  }

  const dummySources: AudioScheduledSourceNode[] = [];
  const fakeNote: LeadNote = {
    id: 'preview',
    midi,
    startBeat: 0,
    durationBeats: 1,
    velocity: 0.9,
  };

  scheduleLeadVoice(
    ctx,
    fakeNote,
    null,
    { ...params, glideMs: 0 },
    hpf,
    null,
    now,
    holdSec,
    stopLimit,
    dummySources
  );
}