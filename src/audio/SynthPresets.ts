import type { BuiltinEvent, BuiltinEventType } from '../types/project';
import type { ScheduleOptions } from './RenderGraph';

const FADE_SEC = 0.004; // クリックノイズ防止用の4msフェード

export interface ChordProgressionPreset {
  id: 'royal' | 'komuro' | 'frenchcore-minor' | 'canon-rise';
  name: string;
  romanLabel: string;
  degrees: [number, number, number, number];
  defaultScale: 'major' | 'minor';
  /** マイナースケール時にドミナント等のVをメジャー3rdにする対象度数 */
  forceMajorDegrees?: number[];
}

export const CHORD_PROGRESSIONS: readonly ChordProgressionPreset[] = [
  {
    id: 'royal',
    name: '王道進行',
    romanLabel: 'IV - V - iii - vi',
    degrees: [3, 4, 2, 5],
    defaultScale: 'major',
  },
  {
    id: 'komuro',
    name: '小室進行',
    romanLabel: 'vi - IV - V - I',
    degrees: [5, 3, 4, 0],
    defaultScale: 'major',
  },
  {
    id: 'frenchcore-minor',
    name: 'Frenchcore定番マイナー進行',
    romanLabel: 'i - VI - III - VII',
    degrees: [0, 5, 2, 6],
    defaultScale: 'minor',
  },
  {
    id: 'canon-rise',
    name: 'カノン系上昇進行',
    romanLabel: 'i - VII - VI - V',
    degrees: [0, 6, 5, 4],
    defaultScale: 'minor',
    forceMajorDegrees: [4],
  },
] as const;

export interface PresetMeta {
  type: BuiltinEventType;
  label: string;
  shortLabel: string;
  color: string;
  defaultDurationBeats: number;
  defaultVolume: number;
  description: string;
}

export const BUILTIN_PRESET_META: readonly PresetMeta[] = [
  {
    type: 'riser-noise',
    label: 'Riser Noise',
    shortLabel: 'Riser',
    color: '#22d3ee',
    defaultDurationBeats: 16,
    defaultVolume: 0.85,
    description: 'ホワイトノイズ + HPF/BPFスイープ上昇 + クレッシェンド',
  },
  {
    type: 'impact',
    label: 'Drop Impact',
    shortLabel: 'Impact',
    color: '#fb923c',
    defaultDurationBeats: 4,
    defaultVolume: 0.95,
    description: '120Hz→30Hzサブ降下 + 高域ノイズ + 自動生成IRリバーブ',
  },
  {
    type: 'snare-buildup',
    label: 'Snare Buildup',
    shortLabel: 'Snare',
    color: '#fbbf24',
    defaultDurationBeats: 16,
    defaultVolume: 0.9,
    description: '8分→16分→32分自動加速ロール + ピッチ＆HPF上昇',
  },
  {
    type: 'offbeat-hat',
    label: 'Offbeat Hat',
    shortLabel: 'OffHat',
    color: '#34d399',
    defaultDurationBeats: 16,
    defaultVolume: 0.75,
    description: '拍裏(+0.5拍)自動配置の金属的ハイハット (HPF 8kHz+)',
  },
  {
    type: 'supersaw-chords',
    label: 'Supersaw Chords',
    shortLabel: 'Chords',
    color: '#a78bfa',
    defaultDurationBeats: 16,
    defaultVolume: 0.85,
    description: '5〜7デチューンSawパン振り + LPF + 内蔵リバーブのコード進行',
  },
] as const;

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${octave}`;
}

export function getChordProgressionById(id?: string): ChordProgressionPreset {
  return (
    CHORD_PROGRESSIONS.find((p) => p.id === id) ??
    CHORD_PROGRESSIONS[2] // デフォルト: Frenchcore定番マイナー進行
  );
}

/**
 * 指定のコード進行・ルートキー・スケールから4コード分のMIDIノート配列とコード名を生成
 */
export function resolveProgressionChords(
  progressionId: string | undefined,
  keyRoot = 53,
  scaleOverride?: 'major' | 'minor'
): Array<{ label: string; notes: number[] }> {
  const preset = getChordProgressionById(progressionId);
  const scale = scaleOverride ?? preset.defaultScale;
  const intervals = scale === 'major' ? MAJOR_SCALE : MINOR_SCALE;

  return preset.degrees.map((degree) => {
    const rootInterval = intervals[degree % 7];
    const thirdDegree = (degree + 2) % 7;
    const fifthDegree = (degree + 4) % 7;

    let thirdInterval = intervals[thirdDegree] + (degree + 2 >= 7 ? 12 : 0);
    const fifthInterval = intervals[fifthDegree] + (degree + 4 >= 7 ? 12 : 0);

    // カノン系上昇進行のマイナー時Vなど、明示的メジャー化が必要な場合
    if (scale === 'minor' && preset.forceMajorDegrees?.includes(degree)) {
      thirdInterval = rootInterval + 4;
    }

    const thirdSemi = thirdInterval - rootInterval;
    const fifthSemi = fifthInterval - rootInterval;

    // コード名ラベル生成
    const rootPc = (((keyRoot + rootInterval) % 12) + 12) % 12;
    let suffix = '';
    if (thirdSemi === 3 && fifthSemi === 6) suffix = 'dim';
    else if (thirdSemi === 3) suffix = 'm';
    const label = `${NOTE_NAMES_SHARP[rootPc]}${suffix}`;

    // ベース音はkeyRoot近辺に収め、コード構成音は中〜高域へ綺麗にヴォイシング
    const foldedBassOffset = rootInterval >= 9 ? rootInterval - 12 : rootInterval;
    const bassMidi = keyRoot + foldedBassOffset;

    const foldUpper = (midi: number): number => {
      let m = midi;
      while (m < keyRoot + 8) m += 12;
      while (m > keyRoot + 23) m -= 12;
      return m;
    };

    const upperRoot = foldUpper(keyRoot + rootInterval + 12);
    const upperThird = foldUpper(keyRoot + thirdInterval + 12);
    const upperFifth = foldUpper(keyRoot + fifthInterval + 12);

    const uniqueUpper = Array.from(new Set([upperRoot, upperThird, upperFifth])).sort(
      (a, b) => a - b
    );

    return {
      label,
      notes: [bassMidi, ...uniqueUpper],
    };
  });
}

// --- 決定論的PRNG（リアルタイム再生とOffline WAV書き出しで完全同一波形を保証） ---
function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ContextSynthBuffers {
  whiteNoise: AudioBuffer;
  impactReverbIR: AudioBuffer;
  supersawReverbIR: AudioBuffer;
}

const contextBufferCache = new WeakMap<BaseAudioContext, ContextSynthBuffers>();

function createStereoWhiteNoise(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const rand = createSeededRandom(0x51a9c0de);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = rand() * 2 - 1;
    }
  }
  return buffer;
}

/**
 * 畳み込みリバーブ用のインパルス応答（IR）をコードで自動生成
 */
function createReverbIR(
  ctx: BaseAudioContext,
  durationSec: number,
  decayPower: number,
  preDelaySec: number,
  dampingAlpha: number,
  seed: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const preDelaySamples = Math.floor(sampleRate * preDelaySec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const rand = createSeededRandom(seed);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lpState = 0;
    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }
      const t = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      // 指数ディケイ＋1次ローパスで自然な高域減衰を付与
      const env = Math.pow(1 - t, decayPower);
      const raw = (rand() * 2 - 1) * env;
      const damp = Math.min(0.95, dampingAlpha + t * 0.35);
      lpState = lpState * damp + raw * (1 - damp);
      data[i] = lpState * 1.4;
    }
  }
  return buffer;
}

function getContextSynthBuffers(ctx: BaseAudioContext): ContextSynthBuffers {
  const cached = contextBufferCache.get(ctx);
  if (cached) return cached;

  const created: ContextSynthBuffers = {
    whiteNoise: createStereoWhiteNoise(ctx, 4.0),
    impactReverbIR: createReverbIR(ctx, 1.15, 2.8, 0.006, 0.32, 0x1a2b3c4d),
    supersawReverbIR: createReverbIR(ctx, 2.2, 2.3, 0.014, 0.45, 0x9f8e7d6c),
  };
  contextBufferCache.set(ctx, created);
  return created;
}

// --- 1. ホワイトノイズライザー (riser-noise) ---
function scheduleRiserNoise(
  ctx: BaseAudioContext,
  event: BuiltinEvent,
  destination: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  buffers: ContextSynthBuffers
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = event.startBeat;
  const evEnd = event.startBeat + event.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat || event.durationBeats <= 0.01) return;

  const playStart = Math.max(startBeat, evStart);
  const playEnd = Math.min(endBeat, evEnd);
  const playDurSec = (playEnd - playStart) * secPerBeat;
  if (playDurSec <= 0.008) return;

  const p0 = (playStart - evStart) / event.durationBeats;
  const p1 = (playEnd - evStart) / event.durationBeats;
  const when = baseTime + (playStart - startBeat) * secPerBeat;
  const stopAt = when + playDurSec;

  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = buffers.whiteNoise;
  noiseSrc.loop = true;

  // HPFとレゾナントBPFを並列上昇させて存在感のあるライザーを合成
  const hpFilter = ctx.createBiquadFilter();
  hpFilter.type = 'highpass';
  hpFilter.Q.value = 1.2;
  const hpStartHz = 140 * Math.pow(5200 / 140, p0);
  const hpEndHz = 140 * Math.pow(5200 / 140, p1);
  hpFilter.frequency.setValueAtTime(hpStartHz, when);
  hpFilter.frequency.exponentialRampToValueAtTime(Math.max(20, hpEndHz), stopAt);

  const bpFilter = ctx.createBiquadFilter();
  bpFilter.type = 'bandpass';
  bpFilter.Q.value = 2.4;
  const bpStartHz = 240 * Math.pow(10500 / 240, p0);
  const bpEndHz = 240 * Math.pow(10500 / 240, p1);
  bpFilter.frequency.setValueAtTime(bpStartHz, when);
  bpFilter.frequency.exponentialRampToValueAtTime(Math.max(20, bpEndHz), stopAt);

  const hpGain = ctx.createGain();
  hpGain.gain.value = 0.48;
  const bpGain = ctx.createGain();
  bpGain.gain.value = 0.65;

  const envGain = ctx.createGain();
  const vol = Math.max(0, event.volume);
  const fade = Math.min(FADE_SEC, playDurSec * 0.25);

  const gainAtProgress = (p: number) => vol * (0.03 + 0.85 * Math.pow(p, 1.7));
  envGain.gain.setValueAtTime(0, when);
  envGain.gain.linearRampToValueAtTime(gainAtProgress(p0), when + fade);

  // 緩やかな指数カーブ感を出すため中間ポイントを複数スケジュール
  const segments = 6;
  for (let i = 1; i <= segments; i++) {
    const frac = i / segments;
    const t = when + fade + (playDurSec - fade * 2) * frac;
    if (t > when + fade + 0.001 && t < stopAt - fade) {
      const p = p0 + (p1 - p0) * frac;
      envGain.gain.linearRampToValueAtTime(gainAtProgress(p), t);
    }
  }
  envGain.gain.linearRampToValueAtTime(gainAtProgress(p1), stopAt - fade);
  envGain.gain.linearRampToValueAtTime(0, stopAt);

  noiseSrc.connect(hpFilter);
  noiseSrc.connect(bpFilter);
  hpFilter.connect(hpGain);
  bpFilter.connect(bpGain);
  hpGain.connect(envGain);
  bpGain.connect(envGain);
  envGain.connect(destination);

  const offsetInNoise = ((playStart - evStart) * secPerBeat) % buffers.whiteNoise.duration;
  noiseSrc.start(when, Math.max(0, offsetInNoise));
  noiseSrc.stop(stopAt + 0.004);
  sources.push(noiseSrc);
}

// --- 2. ドロップ頭インパクト (impact) ---
function scheduleImpact(
  ctx: BaseAudioContext,
  event: BuiltinEvent,
  destination: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  buffers: ContextSynthBuffers
): void {
  const { startBeat, endBeat, baseTime } = options;
  if (event.startBeat < startBeat - 0.001 || event.startBeat >= endBeat) return;

  const when = baseTime + Math.max(0, event.startBeat - startBeat) * secPerBeat;
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const eventEndTime = when + Math.max(event.durationBeats * secPerBeat, 0.4);
  const stopAt = Math.min(rangeEndTime, eventEndTime);
  const availSec = stopAt - when;
  if (availSec <= 0.015) return;

  const impactBus = ctx.createGain();
  const busVol = Math.max(0, event.volume) * 0.92;
  const fade = Math.min(FADE_SEC, availSec * 0.2);
  impactBus.gain.setValueAtTime(0, when);
  impactBus.gain.linearRampToValueAtTime(busVol, when + fade);
  impactBus.gain.setValueAtTime(busVol, stopAt - fade);
  impactBus.gain.linearRampToValueAtTime(0, stopAt);
  impactBus.connect(destination);

  // Layer A: 低域サイン波の高速ピッチダウン (120Hz -> 30Hz)
  const subOsc = ctx.createOscillator();
  subOsc.type = 'sine';
  const pitchDropEnd = when + Math.min(0.42, availSec);
  subOsc.frequency.setValueAtTime(120, when);
  subOsc.frequency.exponentialRampToValueAtTime(30, Math.max(when + 0.01, pitchDropEnd));

  const subDur = Math.min(0.9, availSec);
  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0, when);
  subGain.gain.linearRampToValueAtTime(0.85, when + 0.004);
  subGain.gain.exponentialRampToValueAtTime(0.001, Math.max(when + 0.01, when + subDur - 0.005));
  subGain.gain.linearRampToValueAtTime(0, when + subDur);

  subOsc.connect(subGain);
  subGain.connect(impactBus);

  subOsc.start(when);
  subOsc.stop(when + subDur + 0.004);
  sources.push(subOsc);

  // Layer B: 高域ノイズバースト
  const noiseDur = Math.min(0.65, availSec);
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = buffers.whiteNoise;
  noiseSrc.loop = true;

  const noiseHp = ctx.createBiquadFilter();
  noiseHp.type = 'highpass';
  noiseHp.frequency.setValueAtTime(1800, when);
  noiseHp.frequency.exponentialRampToValueAtTime(4200, Math.max(when + 0.01, when + noiseDur));
  noiseHp.Q.value = 0.8;

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0, when);
  noiseGain.gain.linearRampToValueAtTime(0.58, when + 0.004);
  noiseGain.gain.exponentialRampToValueAtTime(
    0.001,
    Math.max(when + 0.01, when + noiseDur - 0.005)
  );
  noiseGain.gain.linearRampToValueAtTime(0, when + noiseDur);

  noiseSrc.connect(noiseHp);
  noiseHp.connect(noiseGain);
  noiseGain.connect(impactBus);

  noiseSrc.start(when, 0.25);
  noiseSrc.stop(when + noiseDur + 0.004);
  sources.push(noiseSrc);

  // Layer C: 自動生成IRによる短いディケイリバーブ
  const reverbSendHp = ctx.createBiquadFilter();
  reverbSendHp.type = 'highpass';
  reverbSendHp.frequency.value = 180;

  const convolver = ctx.createConvolver();
  convolver.buffer = buffers.impactReverbIR;

  const wetGain = ctx.createGain();
  wetGain.gain.value = 0.55;

  subGain.connect(reverbSendHp);
  noiseGain.connect(reverbSendHp);
  reverbSendHp.connect(convolver);
  convolver.connect(wetGain);
  wetGain.connect(impactBus);
}

// --- 3. 自動ビルドアップスネアロール (snare-buildup) ---
export function computeSnareRollHits(
  durationBeats: number,
  maxDivision: 8 | 16 | 32 = 32
): Array<{ offsetBeat: number; stepBeats: number; progress: number }> {
  const hits: Array<{ offsetBeat: number; stepBeats: number; progress: number }> = [];
  if (durationBeats <= 0.05) return hits;

  let offset = 0;
  while (offset < durationBeats - 1e-5) {
    const progress = Math.min(1, offset / durationBeats);
    let stepBeats = 0.5; // 8分音符
    if (maxDivision === 32) {
      if (progress >= 0.75) stepBeats = 0.125; // 終盤: 32分
      else if (progress >= 0.5) stepBeats = 0.25; // 中盤: 16分
    } else if (maxDivision === 16) {
      if (progress >= 0.5) stepBeats = 0.25;
    }

    hits.push({ offsetBeat: offset, stepBeats, progress });
    offset = Math.round((offset + stepBeats) * 1000) / 1000;
  }
  return hits;
}

function scheduleSnareBuildup(
  ctx: BaseAudioContext,
  event: BuiltinEvent,
  destination: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  buffers: ContextSynthBuffers
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evEnd = event.startBeat + event.durationBeats;
  if (evEnd <= startBeat || event.startBeat >= endBeat) return;

  const maxDivision = event.params.maxDivision ?? 32;
  const pitchRiseSemitones = event.params.pitchRiseSemitones ?? 12;
  const hits = computeSnareRollHits(event.durationBeats, maxDivision);
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const baseVol = Math.max(0, event.volume);

  hits.forEach((hit, index) => {
    const hitBeat = event.startBeat + hit.offsetBeat;
    if (hitBeat < startBeat - 1e-5 || hitBeat >= endBeat - 1e-5) return;

    const when = baseTime + Math.max(0, hitBeat - startBeat) * secPerBeat;
    const hitDur = Math.min(0.145, hit.stepBeats * secPerBeat * 0.94, rangeEndTime - when);
    if (hitDur <= 0.012) return;

    const p = hit.progress;
    const pitchRatio = Math.pow(2, (pitchRiseSemitones * p) / 12);
    const hpFreq = 160 * Math.pow(2400 / 160, p);
    const hitGainVal = baseVol * (0.45 + 0.55 * p);

    const snareHp = ctx.createBiquadFilter();
    snareHp.type = 'highpass';
    snareHp.frequency.value = hpFreq;
    snareHp.Q.value = 0.8;

    const hitOut = ctx.createGain();
    hitOut.gain.value = hitGainVal;
    snareHp.connect(hitOut);
    hitOut.connect(destination);

    // スネア胴（短いサイン波＋高速ピッチドロップ）
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'sine';
    const bodyStartHz = 215 * pitchRatio;
    const bodyEndHz = 135 * pitchRatio;
    bodyOsc.frequency.setValueAtTime(bodyStartHz, when);
    bodyOsc.frequency.exponentialRampToValueAtTime(
      Math.max(40, bodyEndHz),
      when + Math.min(0.045, hitDur * 0.7)
    );

    const bodyDur = Math.min(0.085, hitDur);
    const bodyGain = ctx.createGain();
    const fade = Math.min(FADE_SEC, bodyDur * 0.25);
    bodyGain.gain.setValueAtTime(0, when);
    bodyGain.gain.linearRampToValueAtTime(0.75, when + fade);
    bodyGain.gain.exponentialRampToValueAtTime(
      0.001,
      Math.max(when + fade + 0.002, when + bodyDur - fade)
    );
    bodyGain.gain.linearRampToValueAtTime(0, when + bodyDur);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(snareHp);
    bodyOsc.start(when);
    bodyOsc.stop(when + bodyDur + 0.003);
    sources.push(bodyOsc);

    // スネア響き線（ノイズ＋BPF）
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffers.whiteNoise;
    noiseSrc.loop = true;

    const noiseBp = ctx.createBiquadFilter();
    noiseBp.type = 'bandpass';
    noiseBp.frequency.value = Math.min(12000, 2600 * Math.pow(2.0, p));
    noiseBp.Q.value = 0.85;

    const noiseGain = ctx.createGain();
    const nFade = Math.min(FADE_SEC, hitDur * 0.25);
    noiseGain.gain.setValueAtTime(0, when);
    noiseGain.gain.linearRampToValueAtTime(0.68, when + nFade);
    noiseGain.gain.exponentialRampToValueAtTime(
      0.001,
      Math.max(when + nFade + 0.002, when + hitDur - nFade)
    );
    noiseGain.gain.linearRampToValueAtTime(0, when + hitDur);

    noiseSrc.connect(noiseBp);
    noiseBp.connect(noiseGain);
    noiseGain.connect(snareHp);

    // 連打時の位相干渉（マシンガン効果）を防ぐためヒット毎にノイズ開始位置をずらす
    const noiseOffset = (index * 0.137) % Math.max(0.5, buffers.whiteNoise.duration - 0.2);
    noiseSrc.start(when, noiseOffset);
    noiseSrc.stop(when + hitDur + 0.003);
    sources.push(noiseSrc);
  });
}

// --- 4. Frenchcore定番の裏打ちハイハット (offbeat-hat) ---
function scheduleOffbeatHat(
  ctx: BaseAudioContext,
  event: BuiltinEvent,
  destination: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  buffers: ContextSynthBuffers
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = event.startBeat;
  const evEnd = event.startBeat + event.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat) return;

  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const baseVol = Math.max(0, event.volume);

  const firstWholeBeat = Math.floor(evStart);
  const lastWholeBeat = Math.ceil(evEnd);
  let hitIdx = 0;

  for (let wholeBeat = firstWholeBeat; wholeBeat <= lastWholeBeat; wholeBeat++) {
    const hitBeat = wholeBeat + 0.5;
    if (hitBeat < evStart - 1e-5 || hitBeat >= evEnd - 1e-5) continue;
    if (hitBeat < startBeat - 1e-5 || hitBeat >= endBeat - 1e-5) continue;

    const when = baseTime + Math.max(0, hitBeat - startBeat) * secPerBeat;
    const hatDur = Math.min(0.09, secPerBeat * 0.42, rangeEndTime - when);
    if (hatDur <= 0.012) continue;

    // 8kHz以上のハイパス＋金属的レゾナンスピーク
    const hpFilter = ctx.createBiquadFilter();
    hpFilter.type = 'highpass';
    hpFilter.frequency.value = 8800;
    hpFilter.Q.value = 1.1;

    const metalPeak = ctx.createBiquadFilter();
    metalPeak.type = 'peaking';
    metalPeak.frequency.value = 11400;
    metalPeak.Q.value = 2.4;
    metalPeak.gain.value = 6.5;

    const hatGain = ctx.createGain();
    const fade = Math.min(FADE_SEC, hatDur * 0.2);
    hatGain.gain.setValueAtTime(0, when);
    hatGain.gain.linearRampToValueAtTime(baseVol * 0.56, when + fade);
    hatGain.gain.exponentialRampToValueAtTime(
      0.001,
      Math.max(when + fade + 0.002, when + hatDur - fade)
    );
    hatGain.gain.linearRampToValueAtTime(0, when + hatDur);

    hpFilter.connect(metalPeak);
    metalPeak.connect(hatGain);
    hatGain.connect(destination);

    // 広帯域ノイズ
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffers.whiteNoise;
    noiseSrc.loop = true;
    noiseSrc.connect(hpFilter);

    const noiseOffset = (hitIdx * 0.193) % Math.max(0.5, buffers.whiteNoise.duration - 0.2);
    noiseSrc.start(when, noiseOffset);
    noiseSrc.stop(when + hatDur + 0.003);
    sources.push(noiseSrc);

    // 金属感を強調する非整数倍の高周波矩形波クラスター
    const metalOsc = ctx.createOscillator();
    metalOsc.type = 'square';
    metalOsc.frequency.value = 9320;
    const metalGain = ctx.createGain();
    metalGain.gain.value = 0.09;
    metalOsc.connect(metalGain);
    metalGain.connect(hpFilter);
    metalOsc.start(when);
    metalOsc.stop(when + hatDur + 0.003);
    sources.push(metalOsc);

    hitIdx++;
  }
}

// --- 5. ユーフォリック系Supersawコード (supersaw-chords) ---
// 1ノートあたり5本のデチューンしたノコギリ波＋左右パン振り
const SUPERSAW_VOICES: ReadonlyArray<{ detuneCents: number; pan: number; gain: number }> = [
  { detuneCents: -28, pan: -0.85, gain: 0.16 },
  { detuneCents: -13, pan: -0.45, gain: 0.19 },
  { detuneCents: 0, pan: 0.0, gain: 0.24 },
  { detuneCents: 13, pan: 0.45, gain: 0.19 },
  { detuneCents: 28, pan: 0.85, gain: 0.16 },
];

function scheduleSupersawChords(
  ctx: BaseAudioContext,
  event: BuiltinEvent,
  destination: AudioNode,
  secPerBeat: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  buffers: ContextSynthBuffers
): void {
  const { startBeat, endBeat, baseTime } = options;
  const evStart = event.startBeat;
  const evEnd = event.startBeat + event.durationBeats;
  if (evEnd <= startBeat || evStart >= endBeat || event.durationBeats <= 0.1) return;

  const chords = resolveProgressionChords(
    event.params.progressionId,
    event.params.keyRoot ?? 53,
    event.params.scale
  );
  const chordDurBeats = event.durationBeats / chords.length;

  const playStartOverall = Math.max(startBeat, evStart);
  const playEndOverall = Math.min(endBeat, evEnd);
  const overallWhen = baseTime + (playStartOverall - startBeat) * secPerBeat;
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const reverbTailEnd = Math.min(
    rangeEndTime,
    baseTime + (playEndOverall - startBeat) * secPerBeat + 1.2
  );

  // イベント共通のフィルター＆内蔵リバーブバス
  const hpFilter = ctx.createBiquadFilter();
  hpFilter.type = 'highpass';
  hpFilter.frequency.value = 140; // キックのサブ帯域と干渉させない
  hpFilter.Q.value = 0.7;

  const lpFilter = ctx.createBiquadFilter();
  lpFilter.type = 'lowpass';
  lpFilter.frequency.value = 7200;
  lpFilter.Q.value = 0.85;

  const dryGain = ctx.createGain();
  dryGain.gain.value = 0.76;

  const reverbSend = ctx.createGain();
  reverbSend.gain.value = 0.38;

  const convolver = ctx.createConvolver();
  convolver.buffer = buffers.supersawReverbIR;

  const reverbHp = ctx.createBiquadFilter();
  reverbHp.type = 'highpass';
  reverbHp.frequency.value = 260;

  const eventOut = ctx.createGain();
  const outVol = Math.max(0, event.volume) * 0.28;
  const endFade = Math.min(FADE_SEC, Math.max(0.002, (reverbTailEnd - overallWhen) * 0.2));
  eventOut.gain.setValueAtTime(outVol, overallWhen);
  if (reverbTailEnd > overallWhen + endFade) {
    eventOut.gain.setValueAtTime(outVol, reverbTailEnd - endFade);
    eventOut.gain.linearRampToValueAtTime(0, reverbTailEnd);
  }

  hpFilter.connect(lpFilter);
  lpFilter.connect(dryGain);
  lpFilter.connect(reverbSend);
  reverbSend.connect(convolver);
  convolver.connect(reverbHp);
  dryGain.connect(eventOut);
  reverbHp.connect(eventOut);
  eventOut.connect(destination);

  // 4コードを順番にスケジュール
  chords.forEach((chord, idx) => {
    const cStart = evStart + idx * chordDurBeats;
    const cEnd = cStart + chordDurBeats;
    if (cEnd <= startBeat || cStart >= endBeat) return;

    const pStart = Math.max(startBeat, cStart);
    const pEnd = Math.min(endBeat, cEnd);
    const playDurSec = (pEnd - pStart) * secPerBeat;
    if (playDurSec <= 0.008) return;

    const when = baseTime + (pStart - startBeat) * secPerBeat;
    const stopAt = when + playDurSec;

    const chordGain = ctx.createGain();
    const attack = Math.max(FADE_SEC, Math.min(0.015, playDurSec * 0.25));
    const release = Math.max(FADE_SEC, Math.min(0.022, playDurSec * 0.25));

    chordGain.gain.setValueAtTime(0, when);
    chordGain.gain.linearRampToValueAtTime(1.0, when + attack);
    chordGain.gain.setValueAtTime(1.0, Math.max(when + attack, stopAt - release));
    chordGain.gain.linearRampToValueAtTime(0, stopAt);
    chordGain.connect(hpFilter);

    for (const midi of chord.notes) {
      const freq = midiToFreq(midi);
      for (const voice of SUPERSAW_VOICES) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = voice.detuneCents;

        const vGain = ctx.createGain();
        vGain.gain.value = voice.gain;

        const panner = ctx.createStereoPanner();
        panner.pan.value = voice.pan;

        osc.connect(vGain);
        vGain.connect(panner);
        panner.connect(chordGain);

        osc.start(when);
        osc.stop(stopAt + 0.004);
        sources.push(osc);
      }
    }
  });
}

/**
 * builtinTrack 内の全イベントを BaseAudioContext へスケジュール（リアルタイム・Offline共通）
 */
export function scheduleBuiltinEvents(
  ctx: BaseAudioContext,
  events: BuiltinEvent[],
  destination: AudioNode,
  bpm: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[]
): void {
  if (events.length === 0) return;
  const secPerBeat = 60 / bpm;
  const buffers = getContextSynthBuffers(ctx);

  for (const event of events) {
    if (event.volume <= 0.001) continue;
    switch (event.type) {
      case 'riser-noise':
        scheduleRiserNoise(ctx, event, destination, secPerBeat, options, sources, buffers);
        break;
      case 'impact':
        scheduleImpact(ctx, event, destination, secPerBeat, options, sources, buffers);
        break;
      case 'snare-buildup':
        scheduleSnareBuildup(ctx, event, destination, secPerBeat, options, sources, buffers);
        break;
      case 'offbeat-hat':
        scheduleOffbeatHat(ctx, event, destination, secPerBeat, options, sources, buffers);
        break;
      case 'supersaw-chords':
        scheduleSupersawChords(ctx, event, destination, secPerBeat, options, sources, buffers);
        break;
    }
  }
}