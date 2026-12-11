import type { VocalChopTrack, VocalSlice } from '../types/project';
import type { AudioBufferCache } from './AudioBufferCache';
import type { ScheduleOptions } from './RenderGraph';

/** 全チョップ発音の前後に必ず適用するクリック防止フェード（5〜10msの範囲で7ms） */
const CHOP_FADE_SEC = 0.007;
const MIN_HIGHPASS_HZ = 250;
const MAX_REVERSED_CACHE_ENTRIES = 128;

/** リバーススライスAudioBufferキャッシュ（LRU上限付き） */
const reversedSliceCache = new Map<string, AudioBuffer>();

/** サンプルレート別のコード生成ステレオIRキャッシュ */
const reverbIrCache = new Map<number, AudioBuffer>();

/**
 * リアルタイム再生とOffline書き出しで同一のリバーブIRを生成するための決定論的PRNG（Mulberry32）
 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Context非依存にAudioBufferを生成（非対応環境のみctx.createBufferへフォールバック）
 */
function allocateAudioBuffer(
  ctx: BaseAudioContext,
  numberOfChannels: number,
  length: number,
  sampleRate: number
): AudioBuffer {
  try {
    return new AudioBuffer({ numberOfChannels, length, sampleRate });
  } catch {
    return ctx.createBuffer(numberOfChannels, length, sampleRate);
  }
}

/**
 * Frenchcoreボーカルチョップ向けの深めステレオIRをコード生成＆キャッシュ
 * - プリディレイ 18ms + 減衰時間 2.6秒 + 高域ダンピングで艶のある空間を再現
 */
function getOrCreateReverbIR(ctx: BaseAudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const cached = reverbIrCache.get(sampleRate);
  if (cached) return cached;

  const durationSec = 2.6;
  const preDelaySamples = Math.floor(0.018 * sampleRate);
  const length = Math.max(1, Math.floor(durationSec * sampleRate));
  const irBuffer = allocateAudioBuffer(ctx, 2, length, sampleRate);

  const decayPower = 3.1;
  // ワンポールローパス係数（高域が自然に減衰するディフューズ残響）
  const dampAlpha = 0.32;

  for (let ch = 0; ch < 2; ch++) {
    const data = irBuffer.getChannelData(ch);
    const rand = createSeededRandom(ch === 0 ? 0x4f72656e : 0x6368636f);
    let lpState = 0;

    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }
      const norm = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
      // 立ち上がりの自然なスウェル（初期反射の角を丸める）
      const attackEnv = Math.min(1, (i - preDelaySamples) / (0.012 * sampleRate));
      const tailEnv = Math.pow(1 - norm, decayPower);
      const white = rand() * 2 - 1;
      lpState = lpState + dampAlpha * (white - lpState);
      data[i] = lpState * attackEnv * tailEnv * 0.65;
    }
  }

  reverbIrCache.set(sampleRate, irBuffer);
  return irBuffer;
}

/**
 * 指定スライス範囲のFloat32Arrayを反転コピーしたAudioBufferを生成・キャッシュ
 */
function getOrCreateReversedSliceBuffer(
  ctx: BaseAudioContext,
  fileId: string,
  sourceBuffer: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer | null {
  const sampleRate = sourceBuffer.sampleRate;
  const startSample = Math.max(
    0,
    Math.min(sourceBuffer.length - 1, Math.floor(startSec * sampleRate))
  );
  const endSample = Math.max(
    startSample + 1,
    Math.min(sourceBuffer.length, Math.ceil(endSec * sampleRate))
  );
  const frameCount = endSample - startSample;
  if (frameCount <= 1) return null;

  const cacheKey = `${fileId}|${sampleRate}|${startSample}|${endSample}`;
  const existing = reversedSliceCache.get(cacheKey);
  if (existing) {
    // LRU更新
    reversedSliceCache.delete(cacheKey);
    reversedSliceCache.set(cacheKey, existing);
    return existing;
  }

  const numChannels = sourceBuffer.numberOfChannels;
  const revBuffer = allocateAudioBuffer(ctx, numChannels, frameCount, sampleRate);

  for (let ch = 0; ch < numChannels; ch++) {
    const src = sourceBuffer.getChannelData(ch);
    const dst = revBuffer.getChannelData(ch);
    for (let i = 0; i < frameCount; i++) {
      dst[i] = src[endSample - 1 - i];
    }
  }

  if (reversedSliceCache.size >= MAX_REVERSED_CACHE_ENTRIES) {
    const oldestKey = reversedSliceCache.keys().next().value;
    if (oldestKey !== undefined) {
      reversedSliceCache.delete(oldestKey);
    }
  }
  reversedSliceCache.set(cacheKey, revBuffer);
  return revBuffer;
}

/**
 * ボーカルチョップ専用エフェクトチェーン構築
 * Input -> HPF (250Hz〜) -> 強めコンプレッサー (+メイクアップ) -> 深めIRリバーブ (Dry/Wet) -> Output
 */
function buildVocalChopFxChain(
  ctx: BaseAudioContext,
  track: VocalChopTrack,
  outputNode: AudioNode
): GainNode {
  const inputBus = ctx.createGain();
  inputBus.gain.value = 1.0;

  // 1. ハイパスフィルター（250Hz〜）
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = Math.max(MIN_HIGHPASS_HZ, track.highpassHz);
  hpf.Q.value = 0.8;

  // 2. 強めのコンプレッサー（リードボーカルチョップを前に貼り付かせる）
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -20;
  compressor.knee.value = 6;
  compressor.ratio.value = 10;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;

  const makeupGain = ctx.createGain();
  makeupGain.gain.value = 1.55;

  // 3. コード生成IRによる深めのリバーブ（等パワーDry/Wet）
  const mix = Math.max(0, Math.min(1, track.reverbMix));
  const dryGain = ctx.createGain();
  dryGain.gain.value = Math.cos(mix * Math.PI * 0.5);

  const wetGain = ctx.createGain();
  wetGain.gain.value = Math.sin(mix * Math.PI * 0.5) * 1.15;

  const fxSum = ctx.createGain();
  fxSum.gain.value = 1.0;

  inputBus.connect(hpf);
  hpf.connect(compressor);
  compressor.connect(makeupGain);

  makeupGain.connect(dryGain);
  dryGain.connect(fxSum);

  if (mix > 0.001) {
    const convolver = ctx.createConvolver();
    convolver.buffer = getOrCreateReverbIR(ctx);

    // リバーブ濁り防止のウェット側ハイパス
    const wetHpf = ctx.createBiquadFilter();
    wetHpf.type = 'highpass';
    wetHpf.frequency.value = Math.max(300, track.highpassHz);
    wetHpf.Q.value = 0.7;

    makeupGain.connect(convolver);
    convolver.connect(wetHpf);
    wetHpf.connect(wetGain);
    wetGain.connect(fxSum);
  }

  fxSum.connect(outputNode);
  return inputBus;
}

/**
 * VocalChopTrack の全ステップを BaseAudioContext 上へスケジュール
 * （RenderGraph側から拍同期ダッキング＋トラックボリュームへ接続された destinationNode を受け取る）
 */
export function scheduleVocalChopTrack(
  ctx: BaseAudioContext,
  track: VocalChopTrack,
  cache: AudioBufferCache,
  bpm: number,
  options: ScheduleOptions,
  destinationNode: AudioNode,
  sources: AudioScheduledSourceNode[]
): void {
  if (!track.sourceFileId || track.slices.length === 0 || track.steps.length === 0) {
    return;
  }

  const sourceBuffer = cache.getBuffer(track.sourceFileId);
  if (!sourceBuffer) return;

  const secPerBeat = 60 / bpm;
  const { startBeat, endBeat, baseTime } = options;
  const segmentEndTime = baseTime + (endBeat - startBeat) * secPerBeat;

  const sliceMap = new Map<string, VocalSlice>();
  for (const s of track.slices) {
    sliceMap.set(s.id, s);
  }

  const sortedSteps = [...track.steps]
    .filter((st) => st.beat < endBeat)
    .sort((a, b) => a.beat - b.beat);

  if (sortedSteps.length === 0) return;

  // 専用エフェクトチェーン（HPF 250Hz〜 -> 強コンプ -> 深めIRリバーブ -> destinationNode）
  const fxInput = buildVocalChopFxChain(ctx, track, destinationNode);

  for (let i = 0; i < sortedSteps.length; i++) {
    const step = sortedSteps[i];
    const nextStep = sortedSteps[i + 1];
    const slice = sliceMap.get(step.sliceId);
    if (!slice) continue;

    const clampedStartSec = Math.max(
      0,
      Math.min(sourceBuffer.duration - 0.01, slice.startSec)
    );
    const clampedEndSec = Math.max(
      clampedStartSec + 0.01,
      Math.min(sourceBuffer.duration, slice.endSec)
    );
    const sliceDurSec = clampedEndSec - clampedStartSec;
    if (sliceDurSec <= 0.005) continue;

    const totalSemitones = Math.max(
      -24,
      Math.min(24, slice.semitoneOffset + step.semitoneOffset)
    );
    const playbackRate = Math.pow(2, totalSemitones / 12);
    const naturalPlaySec = sliceDurSec / playbackRate;

    const rawWhen = baseTime + (step.beat - startBeat) * secPerBeat;
    // 次ステップが来たらモノフォニックにチョークしてキレを維持（リバーブ残響は自然に残る）
    const nextStepTime =
      nextStep !== undefined
        ? baseTime + (nextStep.beat - startBeat) * secPerBeat
        : segmentEndTime;
    const stopTime = Math.min(rawWhen + naturalPlaySec, nextStepTime, segmentEndTime);

    // 再生開始位置より前に終了済みのステップはスキップ
    if (stopTime <= baseTime + 0.002) continue;

    let when = rawWhen;
    let skippedTimelineSec = 0;
    if (when < baseTime) {
      skippedTimelineSec = baseTime - when;
      when = baseTime;
    }

    const playDur = stopTime - when;
    if (playDur <= 0.002) continue;

    let playBuffer: AudioBuffer;
    let bufferOffsetSec: number;

    if (slice.reverse) {
      const reversed = getOrCreateReversedSliceBuffer(
        ctx,
        track.sourceFileId,
        sourceBuffer,
        clampedStartSec,
        clampedEndSec
      );
      if (!reversed) continue;
      playBuffer = reversed;
      bufferOffsetSec = skippedTimelineSec * playbackRate;
      if (bufferOffsetSec >= reversed.duration - 0.001) continue;
    } else {
      playBuffer = sourceBuffer;
      bufferOffsetSec = clampedStartSec + skippedTimelineSec * playbackRate;
      if (bufferOffsetSec >= clampedEndSec - 0.001) continue;
    }

    const src = ctx.createBufferSource();
    src.buffer = playBuffer;
    src.playbackRate.value = playbackRate;

    // 全チョップ発音の前後に必ず 5〜10ms（7ms）の極短フェードイン／フェードアウトを適用
    const voiceGain = ctx.createGain();
    const targetGain = Math.max(0, Math.min(2.0, slice.gain * step.velocity));
    const fadeSec = Math.min(CHOP_FADE_SEC, playDur * 0.45);
    const fadeOutStart = Math.max(when + fadeSec, stopTime - fadeSec);

    voiceGain.gain.setValueAtTime(0, when);
    voiceGain.gain.linearRampToValueAtTime(targetGain, when + fadeSec);
    voiceGain.gain.setValueAtTime(targetGain, fadeOutStart);
    voiceGain.gain.linearRampToValueAtTime(0, stopTime);

    src.connect(voiceGain);
    voiceGain.connect(fxInput);

    src.start(when, bufferOffsetSec);
    src.stop(stopTime + 0.002);
    sources.push(src);
  }
}

/**
 * スライサー画面での単発試聴用スケジュール関数（AudioEngine経由で呼び出し）
 */
export function triggerVocalSlicePreview(
  ctx: AudioContext,
  track: VocalChopTrack,
  cache: AudioBufferCache,
  slice: VocalSlice,
  overrideSemitone = 0,
  velocity = 1.0
): { stop: () => void } | null {
  if (!track.sourceFileId) return null;
  const sourceBuffer = cache.getBuffer(track.sourceFileId);
  if (!sourceBuffer) return null;

  const clampedStartSec = Math.max(
    0,
    Math.min(sourceBuffer.duration - 0.01, slice.startSec)
  );
  const clampedEndSec = Math.max(
    clampedStartSec + 0.01,
    Math.min(sourceBuffer.duration, slice.endSec)
  );
  const sliceDurSec = clampedEndSec - clampedStartSec;
  if (sliceDurSec <= 0.005) return null;

  const totalSemitones = Math.max(
    -24,
    Math.min(24, slice.semitoneOffset + overrideSemitone)
  );
  const playbackRate = Math.pow(2, totalSemitones / 12);
  const playDur = sliceDurSec / playbackRate;

  let playBuffer: AudioBuffer;
  let bufferOffsetSec: number;

  if (slice.reverse) {
    const reversed = getOrCreateReversedSliceBuffer(
      ctx,
      track.sourceFileId,
      sourceBuffer,
      clampedStartSec,
      clampedEndSec
    );
    if (!reversed) return null;
    playBuffer = reversed;
    bufferOffsetSec = 0;
  } else {
    playBuffer = sourceBuffer;
    bufferOffsetSec = clampedStartSec;
  }

  const outGain = ctx.createGain();
  outGain.gain.value = Math.max(0.1, track.volume);
  outGain.connect(ctx.destination);

  const fxInput = buildVocalChopFxChain(ctx, track, outGain);

  const when = ctx.currentTime + 0.005;
  const stopTime = when + playDur;
  const fadeSec = Math.min(CHOP_FADE_SEC, playDur * 0.45);
  const targetGain = Math.max(0, Math.min(2.0, slice.gain * velocity));

  const voiceGain = ctx.createGain();
  voiceGain.gain.setValueAtTime(0, when);
  voiceGain.gain.linearRampToValueAtTime(targetGain, when + fadeSec);
  voiceGain.gain.setValueAtTime(
    targetGain,
    Math.max(when + fadeSec, stopTime - fadeSec)
  );
  voiceGain.gain.linearRampToValueAtTime(0, stopTime);

  const src = ctx.createBufferSource();
  src.buffer = playBuffer;
  src.playbackRate.value = playbackRate;
  src.connect(voiceGain);
  voiceGain.connect(fxInput);

  src.start(when, bufferOffsetSec);
  src.stop(stopTime + 0.002);

  return {
    stop: () => {
      try {
        src.stop();
        src.disconnect();
        outGain.disconnect();
      } catch {
        // 既に停止済みなら無視
      }
    },
  };
}

/**
 * 新規プロジェクト初期化時などにリバースキャッシュを破棄
 */
export function clearVocalChopCaches(): void {
  reversedSliceCache.clear();
}