import type { AudioClip, RemixProject } from '../types/project';
import type { AudioBufferCache } from './AudioBufferCache';

interface SignalsmithScheduleOptions {
  output?: number;
  active?: boolean;
  input?: number;
  rate?: number;
  semitones?: number;
  tonalityHz?: number;
  formantSemitones?: number;
  formantCompensation?: boolean;
  formantBaseHz?: number;
}

interface SignalsmithStretchNode extends AudioWorkletNode {
  addBuffers: (channelData: Float32Array[]) => Promise<number>;
  dropBuffers: (toSeconds?: number) => Promise<unknown>;
  schedule: (options: SignalsmithScheduleOptions) => Promise<void> | void;
  latency?: () => number | Promise<number>;
}

type SignalsmithStretchFactory = (
  audioContext: BaseAudioContext,
  channelOptions?: {
    numberOfInputs?: number;
    numberOfOutputs?: number;
    outputChannelCount?: number[];
  }
) => Promise<SignalsmithStretchNode>;

export interface ClipStretchDescriptor {
  needsStretch: boolean;
  fileId: string;
  rate: number;
  pitchSemitones: number;
  formantCompensation: boolean;
  cacheKey: string;
}

let cachedFactoryPromise: Promise<SignalsmithStretchFactory> | null = null;
const pendingBakeJobs = new Map<string, Promise<AudioBuffer>>();

/**
 * Viteの独立配信パスから signalsmith-stretch をロード
 */
async function loadSignalsmithStretchFactory(): Promise<SignalsmithStretchFactory> {
  if (!cachedFactoryPromise) {
    const base = import.meta.env.BASE_URL || '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    const moduleUrl = `${normalizedBase}vendor/SignalsmithStretch.mjs`;

    cachedFactoryPromise = import(/* @vite-ignore */ moduleUrl).then((mod) => {
      const factory = (mod.default ?? mod.SignalsmithStretch ?? mod) as unknown;
      if (typeof factory !== 'function') {
        throw new Error('SignalsmithStretch モジュールの初期化関数が見つかりません。');
      }
      return factory as SignalsmithStretchFactory;
    });
  }
  return cachedFactoryPromise;
}

/**
 * タイムライン1秒に対して元音源が何秒進むかを算出（repitch / preserve-pitch 共通基準）
 */
export function getClipSourceSpeed(clip: AudioClip, projectBpm: number): number {
  const bpmRatio = clip.sourceBpm ? projectBpm / clip.sourceBpm : 1.0;
  if (clip.stretchMode === 'preserve-pitch') {
    return bpmRatio;
  }
  return bpmRatio * Math.pow(2, clip.pitchSemitones / 12);
}

/**
 * ストレッチキャッシュ用の一意キーを生成
 */
export function buildStretchCacheKey(
  fileId: string,
  rate: number,
  pitchSemitones: number,
  formantCompensation: boolean
): string {
  const rateStr = rate.toFixed(5);
  const pitchStr = pitchSemitones.toFixed(2);
  const fmtStr = formantCompensation ? 'fmt1' : 'fmt0';
  return `${fileId}::r=${rateStr}::p=${pitchStr}::${fmtStr}`;
}

/**
 * クリップが signalsmith-stretch による事前ベイクを必要とするか判定し、パラメータを返す
 */
export function getClipStretchDescriptor(
  clip: AudioClip,
  projectBpm: number
): ClipStretchDescriptor {
  const rate = clip.sourceBpm ? Math.max(0.25, Math.min(4.0, projectBpm / clip.sourceBpm)) : 1.0;
  const pitchSemitones = Math.max(-12, Math.min(12, clip.pitchSemitones));
  const formantCompensation = Boolean(clip.formantCompensation);

  const isIdentity =
    Math.abs(rate - 1.0) < 0.0005 && Math.abs(pitchSemitones) < 0.01;
  const needsStretch = clip.stretchMode === 'preserve-pitch' && !isIdentity;

  return {
    needsStretch,
    fileId: clip.fileId,
    rate,
    pitchSemitones,
    formantCompensation,
    cacheKey: buildStretchCacheKey(clip.fileId, rate, pitchSemitones, formantCompensation),
  };
}

/**
 * OfflineAudioContext 上で signalsmith-stretch を実行し、ストレッチ済み AudioBuffer を生成
 */
async function renderStretchedAudioBuffer(
  sourceBuffer: AudioBuffer,
  rate: number,
  pitchSemitones: number,
  formantCompensation: boolean
): Promise<AudioBuffer> {
  const SignalsmithStretch = await loadSignalsmithStretchFactory();

  const channels = Math.max(1, Math.min(2, sourceBuffer.numberOfChannels));
  const sampleRate = sourceBuffer.sampleRate;
  const outputFrames = Math.max(1, Math.round(sourceBuffer.length / rate));

  // AudioWorklet 内部レイテンシを吸収するためのプリロールを確保
  const preRollSec = 0.2;
  const preRollFrames = Math.round(preRollSec * sampleRate);
  const totalFrames = preRollFrames + outputFrames;

  const offlineCtx = new OfflineAudioContext(channels, totalFrames, sampleRate);
  const stretchNode = await SignalsmithStretch(offlineCtx, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [channels],
  });

  // チャンネル配列をコピーして AudioWorklet へ転送
  const channelArrays: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) {
    const src = sourceBuffer.getChannelData(ch);
    const copy = new Float32Array(new ArrayBuffer(src.length * 4));
    copy.set(src);
    channelArrays.push(copy);
  }

  await stretchNode.addBuffers(channelArrays);
  stretchNode.connect(offlineCtx.destination);

  let measuredLatency = preRollSec;
  if (typeof stretchNode.latency === 'function') {
    const raw = await Promise.resolve(stretchNode.latency());
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      measuredLatency = Math.min(preRollSec, Math.max(0.05, raw + 0.02));
    }
  }
  const actualPreRollFrames = Math.round(measuredLatency * sampleRate);

  await Promise.resolve(
    stretchNode.schedule({
      output: measuredLatency,
      active: true,
      input: 0,
      rate,
      semitones: pitchSemitones,
      tonalityHz: 8000,
      formantCompensation,
      formantBaseHz: 0,
    })
  );

  const rendered = await offlineCtx.startRendering();

  // プリロール部分を正確にトリムし、元音源 0.0s に厳密同期した AudioBuffer を構築
  const trimmed = offlineCtx.createBuffer(channels, outputFrames, sampleRate);
  for (let ch = 0; ch < channels; ch++) {
    const renderedData = rendered.getChannelData(ch);
    const sliceEnd = Math.min(renderedData.length, actualPreRollFrames + outputFrames);
    const out = new Float32Array(new ArrayBuffer(outputFrames * 4));
    if (actualPreRollFrames < sliceEnd) {
      out.set(renderedData.subarray(actualPreRollFrames, sliceEnd), 0);
    }
    trimmed.copyToChannel(out, ch);
  }

  return trimmed;
}

/**
 * クリップ単位でストレッチ済みバッファを事前ベイクして AudioBufferCache へ保存
 */
export async function bakeStretchedBuffer(
  descriptor: ClipStretchDescriptor,
  cache: AudioBufferCache
): Promise<AudioBuffer | null> {
  if (!descriptor.needsStretch) {
    return cache.getBuffer(descriptor.fileId);
  }

  const existing = cache.getStretchedBuffer(descriptor.cacheKey);
  if (existing) return existing;

  const sourceBuffer = cache.getBuffer(descriptor.fileId);
  if (!sourceBuffer) return null;

  const inFlight = pendingBakeJobs.get(descriptor.cacheKey);
  if (inFlight) return inFlight;

  const job = renderStretchedAudioBuffer(
    sourceBuffer,
    descriptor.rate,
    descriptor.pitchSemitones,
    descriptor.formantCompensation
  )
    .then((baked) => {
      cache.setStretchedBuffer(descriptor.cacheKey, baked);
      return baked;
    })
    .finally(() => {
      pendingBakeJobs.delete(descriptor.cacheKey);
    });

  pendingBakeJobs.set(descriptor.cacheKey, job);
  return job;
}

/**
 * プロジェクト内の全 preserve-pitch クリップのうち未ベイク分を一括生成（WAV書出前などに使用）
 */
export async function ensureProjectStretchedBuffers(
  project: RemixProject,
  cache: AudioBufferCache
): Promise<void> {
  const uniqueDescriptors = new Map<string, ClipStretchDescriptor>();

  for (const track of project.stemTracks) {
    for (const clip of track.clips) {
      const desc = getClipStretchDescriptor(clip, project.bpm);
      if (desc.needsStretch && !cache.getStretchedBuffer(desc.cacheKey)) {
        uniqueDescriptors.set(desc.cacheKey, desc);
      }
    }
  }

  if (uniqueDescriptors.size === 0) return;

  for (const desc of uniqueDescriptors.values()) {
    await bakeStretchedBuffer(desc, cache);
  }
}