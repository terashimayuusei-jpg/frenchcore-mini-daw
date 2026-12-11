import type { AudioBufferCache } from './AudioBufferCache';
import type { ScheduleOptions } from './RenderGraph';
import type { OneShotTrack } from '../types/project';

const FADE_SEC = 0.003;

let reversedBufferCache = new WeakMap<AudioBuffer, AudioBuffer>();

export function clearOneShotCaches(): void {
  reversedBufferCache = new WeakMap<AudioBuffer, AudioBuffer>();
}

function getReversedAudioBuffer(
  ctx: BaseAudioContext,
  original: AudioBuffer
): AudioBuffer {
  const cached = reversedBufferCache.get(original);
  if (cached) return cached;

  const reversed = ctx.createBuffer(
    original.numberOfChannels,
    original.length,
    original.sampleRate
  );
  for (let ch = 0; ch < original.numberOfChannels; ch++) {
    const src = original.getChannelData(ch);
    const dst = reversed.getChannelData(ch);
    const last = src.length - 1;
    for (let i = 0; i < src.length; i++) {
      dst[i] = src[last - i];
    }
  }
  reversedBufferCache.set(original, reversed);
  return reversed;
}

/**
 * UI上でのワンクリック試聴用（クリック配置時・▶ボタン押下時）
 */
export function previewOneShotBuffer(
  ctx: AudioContext,
  buffer: AudioBuffer,
  options: { volume?: number; semitoneOffset?: number; reverse?: boolean } = {}
): void {
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  const volume = Math.max(0, Math.min(1.5, options.volume ?? 0.9));
  const semitoneOffset = options.semitoneOffset ?? 0;
  const reverse = Boolean(options.reverse);

  const playBuffer = reverse ? getReversedAudioBuffer(ctx, buffer) : buffer;
  const rate = Math.pow(2, semitoneOffset / 12);
  const durSec = playBuffer.duration / rate;
  if (durSec <= 0.005) return;

  const now = ctx.currentTime + 0.005;
  const stopAt = now + durSec;
  const fade = Math.min(FADE_SEC, durSec * 0.25);

  const src = ctx.createBufferSource();
  src.buffer = playBuffer;
  src.playbackRate.value = rate;

  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(0, now);
  gainNode.gain.linearRampToValueAtTime(volume, now + fade);
  gainNode.gain.setValueAtTime(volume, Math.max(now + fade, stopAt - fade));
  gainNode.gain.linearRampToValueAtTime(0, stopAt);

  src.connect(gainNode);
  gainNode.connect(ctx.destination);

  src.start(now);
  src.stop(stopAt + 0.004);
}

/**
 * リアルタイム再生・Offline WAV書き出し共通の単音スケジューリング
 */
export function scheduleOneShotTrack(
  ctx: BaseAudioContext,
  track: OneShotTrack,
  destination: AudioNode,
  bpm: number,
  cache: AudioBufferCache,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[]
): void {
  if (track.events.length === 0 || track.samples.length === 0) return;

  const { startBeat, endBeat, baseTime } = options;
  const secPerBeat = 60 / bpm;
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const sampleMap = new Map(track.samples.map((s) => [s.id, s]));

  for (const ev of track.events) {
    const sample = sampleMap.get(ev.sampleId);
    if (!sample) continue;

    const origBuffer = cache.getBuffer(sample.fileId);
    if (!origBuffer) continue;

    const rate = Math.pow(2, ev.semitoneOffset / 12);
    const playBuffer = ev.reverse
      ? getReversedAudioBuffer(ctx, origBuffer)
      : origBuffer;
    const totalDurSec = playBuffer.duration / rate;
    const evEndBeat = ev.beat + totalDurSec / secPerBeat;

    // 再生範囲外はスキップ（途中から再生された長いFXも途中から追従再生）
    if (evEndBeat <= startBeat || ev.beat >= endBeat) continue;

    const amp = Math.max(0, ev.volume) * Math.max(0, sample.gain);
    if (amp <= 0.001) continue;

    const startOffsetBeats = Math.max(0, startBeat - ev.beat);
    const bufferOffsetSec = startOffsetBeats * secPerBeat * rate;
    if (bufferOffsetSec >= playBuffer.duration - 0.003) continue;

    const when = baseTime + Math.max(0, ev.beat - startBeat) * secPerBeat;
    const remainingPlaySec = (playBuffer.duration - bufferOffsetSec) / rate;
    const stopTime = Math.min(when + remainingPlaySec, rangeEndTime);
    const playDur = stopTime - when;
    if (playDur <= 0.004) continue;

    const fade = Math.min(FADE_SEC, playDur * 0.25);
    const evGain = ctx.createGain();
    evGain.gain.setValueAtTime(0, when);
    evGain.gain.linearRampToValueAtTime(amp, when + fade);
    evGain.gain.setValueAtTime(amp, Math.max(when + fade, stopTime - fade));
    evGain.gain.linearRampToValueAtTime(0, stopTime);
    evGain.connect(destination);

    const src = ctx.createBufferSource();
    src.buffer = playBuffer;
    src.playbackRate.value = rate;
    src.connect(evGain);

    src.start(when, bufferOffsetSec);
    src.stop(stopTime + 0.004);
    sources.push(src);
  }
}