import type {
  BuiltinEvent,
  BuiltinEventType,
  ChordQuality,
  ChordStepState,
  CustomChordStep,
  HatPresetType,
  NoiseMode,
  SnareMode,
  SnarePresetType,
} from '../types/project';
import type { ScheduleOptions } from './RenderGraph';


export interface ResolvedNoiseParams {
  mode: NoiseMode;
  highpassHz: number;
  lowpassHz: number;
  stereoWidth: number;
}

export function resolveNoiseParams(
  params?: BuiltinEvent['params']
): ResolvedNoiseParams {
  const rawMode = params?.noiseMode;
  const mode: NoiseMode =
    rawMode === 'steady' || rawMode === 'downlifter' ? rawMode : 'riser';

  const highpassHz = Math.max(
    200,
    Math.min(12000, params?.noiseHighpassHz ?? 3600)
  );
  const lowpassHz = Math.max(
    highpassHz + 400,
    Math.min(20000, params?.noiseLowpassHz ?? 16500)
  );
  const stereoWidth = Math.max(
    0,
    Math.min(1, params?.noiseStereoWidth ?? 0.75)
  );

  return { mode, highpassHz, lowpassHz, stereoWidth };
}

function scheduleNoiseModeEvent(
  ctx: BaseAudioContext,
  destination: AudioNode,
  when: number,
  durationSec: number,
  volume: number,
  cfg: ResolvedNoiseParams,
  progressStart: number,
  progressEnd: number,
  totalDurSec: number,
  sources: AudioScheduledSourceNode[]
): void {
  if (durationSec <= 0.01) return;

  // 最大4秒のステレオノイズを生成してループ再生（長尺ドロップノイズでも軽量）
  const sampleRate = ctx.sampleRate;
  const loopSec = Math.min(4, Math.max(0.5, durationSec + 0.05));
  const frameCount = Math.max(128, Math.ceil(loopSec * sampleRate));
  const buffer = ctx.createBuffer(2, frameCount, sampleRate);
  const chL = buffer.getChannelData(0);
  const chR = buffer.getChannelData(1);
  const sideMix = cfg.stereoWidth;

  for (let i = 0; i < frameCount; i++) {
    const mono = Math.random() * 2 - 1;
    const diff = Math.random() * 2 - 1;
    chL[i] = mono * (1 - sideMix * 0.5) + diff * (sideMix * 0.5);
    chR[i] = mono * (1 - sideMix * 0.5) - diff * (sideMix * 0.5);
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.Q.value = 0.707;

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.Q.value = 0.707;

  const gain = ctx.createGain();
  const baseLevel = Math.max(0.001, volume * 0.24);
  const fadeSec = Math.min(0.015, durationSec * 0.2);

  if (cfg.mode === 'steady') {
    // 音量フラット・帯域固定の定常ホワイトノイズ（トラック側のダッキングでEDM風に揺れる）
    hpf.frequency.setValueAtTime(cfg.highpassHz, when);
    lpf.frequency.setValueAtTime(cfg.lowpassHz, when);

    const fadeIn = progressStart > 0 ? Math.min(0.005, fadeSec) : fadeSec;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(baseLevel, when + fadeIn);
    gain.gain.setValueAtTime(
      baseLevel,
      Math.max(when + fadeIn, when + durationSec - fadeSec)
    );
    gain.gain.linearRampToValueAtTime(0.0001, when + durationSec);
  } else {
    // Downlifter：途中再生にも対応したローパス下降＆指数減衰
    const startHz = Math.max(300, Math.min(18000, cfg.lowpassHz));
    const endHz = 280;
    const freqStart = startHz * Math.pow(endHz / startHz, progressStart);
    const freqEnd = startHz * Math.pow(endHz / startHz, progressEnd);

    hpf.frequency.setValueAtTime(Math.max(300, cfg.highpassHz * 0.35), when);
    lpf.frequency.setValueAtTime(Math.max(280, freqStart), when);
    lpf.frequency.exponentialRampToValueAtTime(
      Math.max(280, freqEnd),
      when + durationSec
    );

    const peak = Math.max(0.001, baseLevel * 1.35);
    const minAmp = 0.0001;
    const ampStart = Math.max(minAmp, peak * Math.pow(minAmp / peak, progressStart));
    const ampEnd = Math.max(minAmp, peak * Math.pow(minAmp / peak, progressEnd));

    if (progressStart <= 0.001) {
      const atkEnd = Math.min(when + durationSec * 0.5, when + 0.008);
      gain.gain.setValueAtTime(minAmp, when);
      gain.gain.linearRampToValueAtTime(peak, atkEnd);
      gain.gain.exponentialRampToValueAtTime(ampEnd, when + durationSec);
    } else {
      gain.gain.setValueAtTime(ampStart, when);
      gain.gain.exponentialRampToValueAtTime(ampEnd, when + durationSec);
    }
  }

  src.connect(hpf);
  hpf.connect(lpf);
  lpf.connect(gain);
  gain.connect(destination);

  const offset = loopSec > 0.5 ? (progressStart * totalDurSec) % (loopSec * 0.85) : 0;
  src.start(when, offset);
  src.stop(when + durationSec + 0.01);
  sources.push(src);
}

export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export const CHORD_QUALITY_INTERVALS: Record<ChordQuality, readonly number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  '5': [0, 7, 12],
};

export const CHORD_QUALITY_LABELS: Record<ChordQuality, string> = {
  maj: '',
  min: 'm',
  sus4: 'sus4',
  sus2: 'sus2',
  maj7: 'maj7',
  min7: 'm7',
  '5': '5',
};

export interface ChordProgressionPreset {
  id: string;
  label: string;
  minor: CustomChordStep[];
  major: CustomChordStep[];
}

export const CHORD_PROGRESSION_PRESETS: readonly ChordProgressionPreset[] = [
  {
    id: 'anthem',
    label: '王道アンセム (i-VI-III-VII / I-V-vi-IV)',
    minor: [
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
      { rootOffset: 8, quality: 'maj', octaveShift: 0 },
      { rootOffset: 3, quality: 'maj', octaveShift: 0 },
      { rootOffset: 10, quality: 'maj', octaveShift: 0 },
    ],
    major: [
      { rootOffset: 0, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
      { rootOffset: 9, quality: 'min', octaveShift: 0 },
      { rootOffset: 5, quality: 'maj', octaveShift: 0 },
    ],
  },
  {
    id: 'komuro',
    label: '小室進行 (i-VI-VII-i / vi-IV-V-I)',
    minor: [
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
      { rootOffset: 8, quality: 'maj', octaveShift: 0 },
      { rootOffset: 10, quality: 'maj', octaveShift: 0 },
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
    ],
    major: [
      { rootOffset: 9, quality: 'min', octaveShift: 0 },
      { rootOffset: 5, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
      { rootOffset: 0, quality: 'maj', octaveShift: 0 },
    ],
  },
  {
    id: 'royal-road',
    label: '王道J-POP (VI-VII-v-i / IV-V-iii-vi)',
    minor: [
      { rootOffset: 8, quality: 'maj', octaveShift: 0 },
      { rootOffset: 10, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'min', octaveShift: 0 },
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
    ],
    major: [
      { rootOffset: 5, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
      { rootOffset: 4, quality: 'min', octaveShift: 0 },
      { rootOffset: 9, quality: 'min', octaveShift: 0 },
    ],
  },
  {
    id: 'euphoric',
    label: 'ユーフォリック上昇 (VI-VII-i-III)',
    minor: [
      { rootOffset: 8, quality: 'maj', octaveShift: 0 },
      { rootOffset: 10, quality: 'maj', octaveShift: 0 },
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
      { rootOffset: 3, quality: 'maj', octaveShift: 0 },
    ],
    major: [
      { rootOffset: 5, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
      { rootOffset: 9, quality: 'min', octaveShift: 0 },
      { rootOffset: 0, quality: 'maj', octaveShift: 0 },
    ],
  },
  {
    id: 'dark-fc',
    label: 'ダーク系 (i-VII-VI-V)',
    minor: [
      { rootOffset: 0, quality: 'min', octaveShift: 0 },
      { rootOffset: 10, quality: 'maj', octaveShift: 0 },
      { rootOffset: 8, quality: 'maj', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
    ],
    major: [
      { rootOffset: 9, quality: 'min', octaveShift: 0 },
      { rootOffset: 7, quality: 'maj', octaveShift: 0 },
      { rootOffset: 5, quality: 'maj', octaveShift: 0 },
      { rootOffset: 4, quality: 'maj', octaveShift: 0 },
    ],
  },
];

export interface ChordRhythmPreset {
  id: string;
  label: string;
  pattern: ChordStepState[];
}

export const DEFAULT_CHORD_PATTERN: ChordStepState[] = [
  1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
];

export const CHORD_RHYTHM_PRESETS: readonly ChordRhythmPreset[] = [
  {
    id: 'sustain',
    label: 'ベタ伸ばし',
    pattern: [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  },
  {
    id: 'fc-332',
    label: '王道3-3-2',
    pattern: [1, 2, 0, 1, 2, 0, 1, 0, 1, 2, 0, 1, 2, 0, 1, 0],
  },
  {
    id: 'offbeat',
    label: '裏打ち',
    pattern: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
  },
  {
    id: 'trance-gate',
    label: 'ゲート刻み',
    pattern: [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0],
  },
  {
    id: 'eighth',
    label: '8分連打',
    pattern: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
  },
  {
    id: 'sixteenth',
    label: '16分連打',
    pattern: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  },
];

export interface ResolvedChordConfig {
  keyRoot: number;
  scale: 'minor' | 'major';
  progressionId: string;
  voices: number;
  detune: number;
  attackMs: number;
  releaseMs: number;
  cutoffHz: number;
  beatsPerStep: 2 | 4 | 8;
  pattern: ChordStepState[];
  chords: CustomChordStep[];
}

export function normalizeKeyRoot(raw?: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : 9;
  return ((n % 12) + 12) % 12;
}

export function getPresetChords(
  progressionId: string | undefined,
  scale: 'minor' | 'major'
): CustomChordStep[] {
  const found =
    CHORD_PROGRESSION_PRESETS.find((p) => p.id === progressionId) ??
    CHORD_PROGRESSION_PRESETS[0];
  return found[scale].map((c) => ({ ...c }));
}

export function formatChordName(keyRoot: number, step: CustomChordStep): string {
  const rootPitch = (normalizeKeyRoot(keyRoot) + ((step.rootOffset % 12) + 12)) % 12;
  return `${NOTE_NAMES[rootPitch]}${CHORD_QUALITY_LABELS[step.quality]}`;
}

export function resolveChordConfig(params: BuiltinEvent['params']): ResolvedChordConfig {
  const keyRoot = normalizeKeyRoot(params.keyRoot);
  const scale: 'minor' | 'major' = params.scale === 'major' ? 'major' : 'minor';
  const progressionId = params.progressionId ?? 'anthem';
  const voices = Math.max(1, Math.min(7, Math.round(params.chordVoices ?? 5)));
  const detune = Math.max(0, Math.min(45, params.chordDetune ?? 18));
  const attackMs = Math.max(2, Math.min(300, params.chordAttackMs ?? 8));
  const releaseMs = Math.max(15, Math.min(600, params.chordReleaseMs ?? 120));
  const cutoffHz = Math.max(800, Math.min(16000, params.chordCutoffHz ?? 9000));
  const beatsPerStep: 2 | 4 | 8 =
    params.chordBeatsPerStep === 2 || params.chordBeatsPerStep === 8
      ? params.chordBeatsPerStep
      : 4;

  const rawPat = params.chordPattern;
  const pattern: ChordStepState[] =
    Array.isArray(rawPat) && rawPat.length === 16
      ? rawPat.map((v) => (v === 1 || v === 2 ? v : 0))
      : [...DEFAULT_CHORD_PATTERN];

  const chords: CustomChordStep[] =
    Array.isArray(params.customChords) && params.customChords.length > 0
      ? params.customChords.map((c) => ({
          rootOffset: ((Math.round(c.rootOffset) % 12) + 12) % 12,
          quality: CHORD_QUALITY_INTERVALS[c.quality] ? c.quality : 'min',
          octaveShift:
            c.octaveShift === -1 || c.octaveShift === 1 ? c.octaveShift : 0,
        }))
      : getPresetChords(progressionId, scale);

  return {
    keyRoot,
    scale,
    progressionId,
    voices,
    detune,
    attackMs,
    releaseMs,
    cutoffHz,
    beatsPerStep,
    pattern,
    chords,
  };
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function getChordMidiNotes(keyRoot: number, chord: CustomChordStep): number[] {
  const baseMidi =
    48 + normalizeKeyRoot(keyRoot) + chord.rootOffset + (chord.octaveShift ?? 0) * 12;
  const normalizedBase = baseMidi > 64 ? baseMidi - 12 : baseMidi;
  const intervals = CHORD_QUALITY_INTERVALS[chord.quality] ?? CHORD_QUALITY_INTERVALS.min;
  return intervals.map((semi) => normalizedBase + semi);
}

// ノイズバッファ生成（コンテキストごとにキャッシュ）
const noiseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;
  const length = Math.floor(ctx.sampleRate * 4);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

// --- 1. Riser Noise ---
// --- 1. Riser Noise / Steady Drop Noise / Downlifter ---
function scheduleRiserNoise(
  ctx: BaseAudioContext,
  ev: BuiltinEvent,
  dest: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  gainMul: number
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = ev.startBeat;
  const evEnd = ev.startBeat + ev.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat) return;

  const playStart = Math.max(startBeat, evStart);
  const playEnd = Math.min(endBeat, evEnd);
  const when = baseTime + (playStart - startBeat) * secPerBeat;
  const dur = (playEnd - playStart) * secPerBeat;
  if (dur <= 0.01) return;

  const totalDur = Math.max(0.05, ev.durationBeats * secPerBeat);
  const progressStart = Math.max(0, Math.min(1, (playStart - evStart) / ev.durationBeats));
  const progressEnd = Math.max(0, Math.min(1, (playEnd - evStart) / ev.durationBeats));

  const noiseCfg = resolveNoiseParams(ev.params);
  if (noiseCfg.mode === 'steady' || noiseCfg.mode === 'downlifter') {
    scheduleNoiseModeEvent(
      ctx,
      dest,
      when,
      dur,
      ev.volume * gainMul,
      noiseCfg,
      progressStart,
      progressEnd,
      totalDur,
      sources
    );
    return;
  }

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  src.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.6;
  const startFreq = 220 * Math.pow(45, progressStart);
  const endFreq = 220 * Math.pow(45, progressEnd);
  filter.frequency.setValueAtTime(Math.min(18000, startFreq), when);
  filter.frequency.exponentialRampToValueAtTime(
    Math.min(18000, Math.max(startFreq + 1, endFreq)),
    when + dur
  );

  const g = ctx.createGain();
  const peak = Math.max(0.001, ev.volume * gainMul * 0.55);
  const startAmp = Math.max(0.001, peak * Math.pow(progressStart, 1.5));
  const endAmp = Math.max(0.001, peak * Math.pow(progressEnd, 1.5));
  g.gain.setValueAtTime(startAmp, when);
  g.gain.linearRampToValueAtTime(endAmp, Math.max(when + 0.005, when + dur - 0.015));
  g.gain.linearRampToValueAtTime(0.0001, when + dur);

  src.connect(filter);
  filter.connect(g);
  g.connect(dest);

  src.start(when, (progressStart * totalDur) % 3.5);
  src.stop(when + dur + 0.01);
  sources.push(src);
}

// --- 2. Impact ---
function scheduleImpact(
  ctx: BaseAudioContext,
  ev: BuiltinEvent,
  dest: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  gainMul: number
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = ev.startBeat;
  const evEnd = ev.startBeat + ev.durationBeats;
  if (evStart < startBeat || evStart >= endBeat) return;

  const when = baseTime + (evStart - startBeat) * secPerBeat;
  const dur = Math.min(evEnd, endBeat) - evStart;
  const durSec = Math.max(0.15, dur * secPerBeat);
  const vol = Math.max(0.001, ev.volume * gainMul);

  // サブドロップ
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(140, when);
  osc.frequency.exponentialRampToValueAtTime(34, when + Math.min(0.65, durSec));

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.0001, when);
  subGain.gain.linearRampToValueAtTime(vol * 0.8, when + 0.004);
  subGain.gain.exponentialRampToValueAtTime(0.0001, when + Math.min(1.2, durSec));

  osc.connect(subGain);
  subGain.connect(dest);
  osc.start(when);
  osc.stop(when + Math.min(1.25, durSec + 0.02));
  sources.push(osc);

  // ノイズバースト
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  noise.loop = true;

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(11000, when);
  lpf.frequency.exponentialRampToValueAtTime(380, when + durSec);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, when);
  noiseGain.gain.linearRampToValueAtTime(vol * 0.55, when + 0.006);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, when + durSec);

  noise.connect(lpf);
  lpf.connect(noiseGain);
  noiseGain.connect(dest);
  noise.start(when);
  noise.stop(when + durSec + 0.02);
  sources.push(noise);
}

// --- 3. Snare (Buildup / Backbeat / Offbeat / Quarter + 音色プリセット) ---
function scheduleSnareBuildup(
  ctx: BaseAudioContext,
  ev: BuiltinEvent,
  dest: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  gainMul: number
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = ev.startBeat;
  const evEnd = ev.startBeat + ev.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat) return;

  const mode: SnareMode = ev.params.snareMode ?? 'buildup';
  const preset: SnarePresetType = ev.params.snarePreset ?? '909-snare';
  const decayMul = Math.max(0.4, Math.min(1.8, ev.params.snareDecay ?? 1.0));
  const fixedPitchSt = Math.max(-12, Math.min(12, ev.params.snarePitchSemitones ?? 0));
  const maxDiv = ev.params.maxDivision ?? 16;
  const pitchRise = ev.params.pitchRiseSemitones ?? 7;
  const vol = Math.max(0.001, ev.volume * gainMul);

  // モード別に発音する拍位置を計算
  const hitBeats: number[] = [];
  if (mode === 'buildup') {
    let cursor = evStart;
    while (cursor < evEnd - 0.001) {
      hitBeats.push(cursor);
      const prog = (cursor - evStart) / Math.max(0.25, ev.durationBeats);
      let div = 4;
      if (prog >= 0.78 && maxDiv >= 32) div = 32;
      else if (prog >= 0.5 && maxDiv >= 16) div = 16;
      else if (prog >= 0.25 && maxDiv >= 8) div = 8;
      cursor += 4 / div;
    }
  } else if (mode === 'offbeat') {
    const firstOffbeat = Math.floor(evStart) + 0.5;
    for (let b = firstOffbeat; b < evEnd - 0.001; b += 1) {
      if (b >= evStart - 0.0001) hitBeats.push(b);
    }
  } else if (mode === 'backbeat') {
    const firstBeat = Math.ceil(evStart - 0.0001);
    for (let b = firstBeat; b < evEnd - 0.001; b += 1) {
      const barPos = ((Math.round(b) % 4) + 4) % 4;
      if (barPos === 1 || barPos === 3) hitBeats.push(b);
    }
  } else {
    // quarter (4分打ち)
    const firstBeat = Math.ceil(evStart - 0.0001);
    for (let b = firstBeat; b < evEnd - 0.001; b += 1) {
      hitBeats.push(b);
    }
  }

  const presetCfg: Record<
    SnarePresetType,
    {
      oscType: OscillatorType;
      bodyStartHz: number;
      bodyEndHz: number;
      bodyDecay: number;
      bodyAmp: number;
      bodyLpfHz?: number;
      noiseHpf: number;
      noisePeakHz: number;
      noisePeakGain: number;
      noiseDecay: number;
      noiseAmp: number;
      clapLayer: boolean;
    }
  > = {
    '909-snare': {
      oscType: 'triangle',
      bodyStartHz: 210,
      bodyEndHz: 115,
      bodyDecay: 0.085,
      bodyAmp: 0.48,
      noiseHpf: 1400,
      noisePeakHz: 2800,
      noisePeakGain: 2.5,
      noiseDecay: 0.11,
      noiseAmp: 0.44,
      clapLayer: false,
    },
    'tight-edm': {
      oscType: 'sine',
      bodyStartHz: 255,
      bodyEndHz: 135,
      bodyDecay: 0.055,
      bodyAmp: 0.52,
      noiseHpf: 2400,
      noisePeakHz: 4800,
      noisePeakGain: 4.0,
      noiseDecay: 0.072,
      noiseAmp: 0.46,
      clapLayer: false,
    },
    'clap-snare': {
      oscType: 'triangle',
      bodyStartHz: 190,
      bodyEndHz: 110,
      bodyDecay: 0.05,
      bodyAmp: 0.28,
      noiseHpf: 1100,
      noisePeakHz: 1850,
      noisePeakGain: 5.5,
      noiseDecay: 0.15,
      noiseAmp: 0.5,
      clapLayer: true,
    },
    'hard-fc': {
      oscType: 'sawtooth',
      bodyStartHz: 265,
      bodyEndHz: 120,
      bodyDecay: 0.095,
      bodyAmp: 0.52,
      bodyLpfHz: 1900,
      noiseHpf: 1800,
      noisePeakHz: 3600,
      noisePeakGain: 6.5,
      noiseDecay: 0.135,
      noiseAmp: 0.52,
      clapLayer: false,
    },
  };

  const cfg = presetCfg[preset];

  for (const beat of hitBeats) {
    if (beat < startBeat || beat >= endBeat) continue;
    const when = baseTime + (beat - startBeat) * secPerBeat;
    const prog = Math.max(
      0,
      Math.min(1, (beat - evStart) / Math.max(0.25, ev.durationBeats))
    );

    // Buildup時のみ音量・ピッチ・明るさを上昇させ、それ以外は一定にする
    const isBuildup = mode === 'buildup';
    const amp = isBuildup ? vol * (0.35 + 0.65 * prog) : vol * 0.92;
    const pitchFactor = isBuildup
      ? Math.pow(2, (pitchRise * prog) / 12)
      : Math.pow(2, fixedPitchSt / 12);

    const bodyDecaySec = Math.max(0.025, cfg.bodyDecay * decayMul);
    const noiseDecaySec = Math.max(0.03, cfg.noiseDecay * decayMul);

    // ボディ（胴鳴り）
    const osc = ctx.createOscillator();
    osc.type = cfg.oscType;
    osc.frequency.setValueAtTime(cfg.bodyStartHz * pitchFactor, when);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, cfg.bodyEndHz * pitchFactor),
      when + Math.min(0.085, bodyDecaySec * 0.85)
    );

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(Math.max(0.0001, amp * cfg.bodyAmp), when);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, when + bodyDecaySec);

    if (cfg.bodyLpfHz) {
      const bodyLpf = ctx.createBiquadFilter();
      bodyLpf.type = 'lowpass';
      bodyLpf.frequency.value = cfg.bodyLpfHz;
      osc.connect(bodyLpf);
      bodyLpf.connect(oscGain);
    } else {
      osc.connect(oscGain);
    }
    oscGain.connect(dest);
    osc.start(when);
    osc.stop(when + bodyDecaySec + 0.01);
    sources.push(osc);

    // スナッピーノイズ
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = cfg.noiseHpf + (isBuildup ? prog * 1200 : 0);

    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = cfg.noisePeakHz;
    peak.Q.value = 1.4;
    peak.gain.value = cfg.noisePeakGain;

    const nGain = ctx.createGain();
    const nPeak = Math.max(0.0001, amp * cfg.noiseAmp);
    if (cfg.clapLayer) {
      // クラップ風の3連フラムアタック＋テール
      nGain.gain.setValueAtTime(nPeak * 0.85, when);
      nGain.gain.exponentialRampToValueAtTime(nPeak * 0.12, when + 0.01);
      nGain.gain.setValueAtTime(nPeak * 0.9, when + 0.011);
      nGain.gain.exponentialRampToValueAtTime(nPeak * 0.14, when + 0.021);
      nGain.gain.setValueAtTime(nPeak, when + 0.022);
      nGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.022 + noiseDecaySec);
    } else {
      nGain.gain.setValueAtTime(nPeak, when);
      nGain.gain.exponentialRampToValueAtTime(0.0001, when + noiseDecaySec);
    }

    noise.connect(hpf);
    hpf.connect(peak);
    peak.connect(nGain);
    nGain.connect(dest);
    noise.start(when, (beat * 0.53) % 2.8);
    noise.stop(when + (cfg.clapLayer ? 0.025 : 0) + noiseDecaySec + 0.015);
    sources.push(noise);
  }
}

// --- 4. Offbeat Hat ---
function scheduleOffbeatHat(
  ctx: BaseAudioContext,
  ev: BuiltinEvent,
  dest: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  gainMul: number
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = ev.startBeat;
  const evEnd = ev.startBeat + ev.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat) return;

  const preset: HatPresetType = ev.params.hatPreset ?? '909-open';
  const decayMul = Math.max(0.4, Math.min(1.8, ev.params.hatDecay ?? 1.0));
  const vol = Math.max(0.001, ev.volume * gainMul);

  const presetCfg: Record<
    HatPresetType,
    { hpf: number; peakHz: number; peakGain: number; baseDecay: number; amp: number }
  > = {
    '909-open': { hpf: 6800, peakHz: 10500, peakGain: 4.5, baseDecay: 0.13, amp: 0.42 },
    'crisp-bright': { hpf: 8500, peakHz: 13000, peakGain: 6.5, baseDecay: 0.11, amp: 0.4 },
    'trashy-fc': { hpf: 5200, peakHz: 8200, peakGain: 7.5, baseDecay: 0.16, amp: 0.46 },
    'tight-closed': { hpf: 7800, peakHz: 11000, peakGain: 3.0, baseDecay: 0.055, amp: 0.38 },
  };
  const cfg = presetCfg[preset];
  const decaySec = Math.min(secPerBeat * 0.48, cfg.baseDecay * decayMul);

  const firstOffbeat = Math.floor(evStart) + 0.5;
  for (let b = firstOffbeat; b < evEnd - 0.001; b += 1) {
    if (b < evStart || b < startBeat || b >= endBeat) continue;
    const when = baseTime + (b - startBeat) * secPerBeat;

    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = cfg.hpf;

    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = cfg.peakHz;
    peak.Q.value = 1.8;
    peak.gain.value = cfg.peakGain;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(vol * cfg.amp, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.02, decaySec));

    noise.connect(hpf);
    hpf.connect(peak);
    peak.connect(g);
    g.connect(dest);

    noise.start(when, (b * 0.37) % 3.0);
    noise.stop(when + decaySec + 0.015);
    sources.push(noise);
  }
}

// --- 5. Supersaw Chords (Step C 強化版) ---
interface ChordGateNote {
  startBeat: number;
  endBeat: number;
}

/**
 * 16分グリッドパターンからコード区間内の連続発音区間 [startBeat, endBeat] を抽出
 */
function extractChordGateNotes(
  blockStartBeat: number,
  blockEndBeat: number,
  eventStartBeat: number,
  pattern: ChordStepState[]
): ChordGateNote[] {
  const stepBeats = 0.25;
  const notes: ChordGateNote[] = [];
  let activeNote: ChordGateNote | null = null;

  const totalSteps = Math.ceil((blockEndBeat - blockStartBeat) / stepBeats);
  for (let i = 0; i < totalSteps; i++) {
    const stepStart = blockStartBeat + i * stepBeats;
    if (stepStart >= blockEndBeat - 0.0005) break;
    const stepEnd = Math.min(blockEndBeat, stepStart + stepBeats);

    const relStep = Math.floor((stepStart - eventStartBeat + 0.0005) / stepBeats);
    const patIdx = ((relStep % 16) + 16) % 16;
    const state = pattern[patIdx];

    if (state === 1) {
      if (activeNote) notes.push(activeNote);
      activeNote = { startBeat: stepStart, endBeat: stepEnd };
    } else if (state === 2) {
      if (activeNote) {
        activeNote.endBeat = stepEnd;
      } else if (i === 0) {
        // コード切替直後の1ステップ目がTIEの場合も自然に発音させる
        activeNote = { startBeat: stepStart, endBeat: stepEnd };
      }
    } else {
      if (activeNote) {
        notes.push(activeNote);
        activeNote = null;
      }
    }
  }

  if (activeNote) notes.push(activeNote);
  return notes;
}

function scheduleSupersawChords(
  ctx: BaseAudioContext,
  ev: BuiltinEvent,
  dest: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  gainMul: number
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = ev.startBeat;
  const evEnd = ev.startBeat + ev.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat) return;

  const cfg = resolveChordConfig(ev.params);
  if (cfg.chords.length === 0) return;

  const attackSec = Math.max(0.002, cfg.attackMs / 1000);
  const releaseSec = Math.max(0.015, cfg.releaseMs / 1000);
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const eventVol = Math.max(0.001, ev.volume * gainMul);

  // コードブロックごとに生成（コード切替時に前コードの余韻を自然に重ねる）
  const blockCount = Math.ceil(ev.durationBeats / cfg.beatsPerStep);

  for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
    const blockStartBeat = evStart + blockIdx * cfg.beatsPerStep;
    const blockEndBeat = Math.min(evEnd, blockStartBeat + cfg.beatsPerStep);
    if (blockStartBeat >= endBeat) break;

    const releaseBeats = releaseSec / secPerBeat;
    if (blockEndBeat + releaseBeats <= startBeat) continue;

    const chord = cfg.chords[blockIdx % cfg.chords.length];
    const midiNotes = getChordMidiNotes(cfg.keyRoot, chord);
    const gateNotes = extractChordGateNotes(
      blockStartBeat,
      blockEndBeat,
      evStart,
      cfg.pattern
    );
    if (gateNotes.length === 0) continue;

    // このブロックで実際に鳴る範囲を算出
    const visibleNotes = gateNotes.filter(
      (n) => n.endBeat + releaseBeats > startBeat && n.startBeat < endBeat
    );
    if (visibleNotes.length === 0) continue;

    const firstStartTime = Math.max(
      baseTime,
      baseTime + (visibleNotes[0].startBeat - startBeat) * secPerBeat
    );
    const lastNoteEndTime =
      baseTime + (visibleNotes[visibleNotes.length - 1].endBeat - startBeat) * secPerBeat;
    const blockStopTime = Math.min(rangeEndTime, lastNoteEndTime + releaseSec + 0.02);
    if (blockStopTime <= firstStartTime + 0.004) continue;

    // ブロック共通のフィルター＆エンベロープGain
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 160;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.Q.value = 0.85;
    lpf.frequency.setValueAtTime(cfg.cutoffHz, firstStartTime);

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, firstStartTime);

    const blockLevel =
      (eventVol * 0.42) / Math.sqrt(Math.max(1, midiNotes.length * cfg.voices));

    const outGain = ctx.createGain();
    outGain.gain.value = blockLevel;

    hpf.connect(lpf);
    lpf.connect(envGain);
    envGain.connect(outGain);
    outGain.connect(dest);

    // 各ゲートノートの立ち上がり(Attack)／余韻(Release)エンベロープをスケジュール
    let cursorTime = firstStartTime;

    for (let i = 0; i < visibleNotes.length; i++) {
      const note = visibleNotes[i];
      const nextNote = visibleNotes[i + 1];

      const rawStart = baseTime + (note.startBeat - startBeat) * secPerBeat;
      const rawEnd = baseTime + (note.endBeat - startBeat) * secPerBeat;

      const tStart = Math.max(cursorTime, rawStart);
      const tEnd = Math.min(rangeEndTime, Math.max(tStart + 0.005, rawEnd));

      const maxReleaseTime = nextNote
        ? Math.min(
            rangeEndTime,
            Math.max(
              tEnd + 0.004,
              baseTime + (nextNote.startBeat - startBeat) * secPerBeat - 0.003
            )
          )
        : rangeEndTime;
      const tReleaseEnd = Math.min(maxReleaseTime, tEnd + releaseSec);

      if (rawStart < baseTime && i === 0) {
        // 再生開始位置がノートの途中だった場合は即立ち上げ
        envGain.gain.setValueAtTime(1.0, tStart);
      } else {
        const atkEnd = Math.min(tEnd, tStart + attackSec);
        envGain.gain.setValueAtTime(0.0001, tStart);
        if (atkEnd > tStart + 0.0005) {
          envGain.gain.linearRampToValueAtTime(1.0, atkEnd);
        } else {
          envGain.gain.setValueAtTime(1.0, tStart + 0.001);
        }

        // 立ち上がり時にほんのりフィルターを輝かせる
        const brightHz = Math.min(18000, cfg.cutoffHz * 1.25);
        lpf.frequency.setValueAtTime(brightHz, tStart);
        lpf.frequency.exponentialRampToValueAtTime(
          Math.max(200, cfg.cutoffHz),
          Math.min(tEnd, tStart + Math.max(0.03, attackSec))
        );
      }

      if (tEnd > tStart + 0.001) {
        envGain.gain.setValueAtTime(1.0, tEnd);
      }
      if (tReleaseEnd > tEnd + 0.001) {
        envGain.gain.exponentialRampToValueAtTime(0.0001, tReleaseEnd);
      } else {
        envGain.gain.setValueAtTime(0.0001, tEnd + 0.001);
      }

      cursorTime = Math.max(cursorTime + 0.001, tReleaseEnd);
    }

    // Supersaw オシレーター群（レイヤー数 1〜7 + ステレオパン分散）
    for (const midi of midiNotes) {
      const freq = midiToFreq(midi);
      for (let v = 0; v < cfg.voices; v++) {
        const norm = cfg.voices === 1 ? 0 : (v / (cfg.voices - 1)) * 2 - 1; // -1 ~ +1
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = norm * cfg.detune;

        if (cfg.voices > 1 && typeof ctx.createStereoPanner === 'function') {
          const panner = ctx.createStereoPanner();
          panner.pan.value = norm * 0.72;
          osc.connect(panner);
          panner.connect(hpf);
        } else {
          osc.connect(hpf);
        }

        osc.start(firstStartTime);
        osc.stop(blockStopTime + 0.01);
        sources.push(osc);
      }
    }
  }
}

/**
 * コードスロット単体の試聴（現在のレイヤー数・デチューン・Attack/Releaseを反映）
 */
export function previewSingleChord(
  ctx: AudioContext,
  chord: CustomChordStep,
  params: BuiltinEvent['params'],
  volume = 0.85
): void {
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  const cfg = resolveChordConfig(params);
  const midiNotes = getChordMidiNotes(cfg.keyRoot, chord);
  const now = ctx.currentTime + 0.008;
  const attackSec = Math.max(0.002, cfg.attackMs / 1000);
  const holdSec = Math.max(0.22, attackSec + 0.14);
  const releaseSec = Math.max(0.03, cfg.releaseMs / 1000);
  const stopAt = now + holdSec + releaseSec;

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 160;

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = cfg.cutoffHz;

  const gain = ctx.createGain();
  const peak =
    (Math.max(0.05, volume) * 0.4) / Math.sqrt(Math.max(1, midiNotes.length * cfg.voices));
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peak, now + attackSec);
  gain.gain.setValueAtTime(peak, now + holdSec);
  gain.gain.exponentialRampToValueAtTime(0.0001, stopAt);

  hpf.connect(lpf);
  lpf.connect(gain);
  gain.connect(ctx.destination);

  for (const midi of midiNotes) {
    const freq = midiToFreq(midi);
    for (let v = 0; v < cfg.voices; v++) {
      const norm = cfg.voices === 1 ? 0 : (v / (cfg.voices - 1)) * 2 - 1;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.detune.value = norm * cfg.detune;

      if (cfg.voices > 1 && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = norm * 0.72;
        osc.connect(panner);
        panner.connect(hpf);
      } else {
        osc.connect(hpf);
      }

      osc.start(now);
      osc.stop(stopAt + 0.02);
    }
  }
}

/**
 * Builtinイベント全体のスケジューリング（リアルタイム再生・WAV書き出し共通）
 */
/**
 * Builtinイベント全体のスケジューリング（リアルタイム再生・WAV書き出し共通）
 */
export function scheduleBuiltinEvents(
  ctx: BaseAudioContext,
  events: BuiltinEvent[],
  destination: AudioNode,
  bpm: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  laneVolumes?: Partial<Record<BuiltinEventType, number>>,
  laneMuted?: Partial<Record<BuiltinEventType, boolean>>,
  laneDestinations?: Partial<Record<BuiltinEventType, AudioNode>>
): void {
  const secPerBeat = 60 / bpm;

  for (const ev of events) {
    if (laneMuted?.[ev.type]) continue;
    const gainMul = laneVolumes?.[ev.type] ?? 1.0;
    if (gainMul <= 0.001) continue;
    const evDest = laneDestinations?.[ev.type] ?? destination;

    switch (ev.type) {
      case 'riser-noise':
        scheduleRiserNoise(ctx, ev, evDest, secPerBeat, options, sources, gainMul);
        break;
      case 'impact':
        scheduleImpact(ctx, ev, evDest, secPerBeat, options, sources, gainMul);
        break;
      case 'snare-buildup':
        scheduleSnareBuildup(ctx, ev, evDest, secPerBeat, options, sources, gainMul);
        break;
      case 'offbeat-hat':
        scheduleOffbeatHat(ctx, ev, evDest, secPerBeat, options, sources, gainMul);
        break;
      case 'supersaw-chords':
        scheduleSupersawChords(
          ctx,
          ev,
          evDest,
          secPerBeat,
          options,
          sources,
          gainMul
        );
        break;
    }
  }
}