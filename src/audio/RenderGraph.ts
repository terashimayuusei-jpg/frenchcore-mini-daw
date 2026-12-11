import type { AutomationPoint, RemixProject, StemTrack } from '../types/project';
import type { AudioBufferCache } from './AudioBufferCache';
import { scheduleBuiltinEvents } from './SynthPresets';
import { scheduleVocalChopTrack } from './VocalChopEngine';

export interface ScheduleOptions {
  /** 再生・書き出し開始位置（拍） */
  startBeat: number;
  /** 再生・書き出し終了位置（拍） */
  endBeat: number;
  /** AudioContext上の基準開始時刻（秒）。Offline時は0 */
  baseTime: number;
}

export interface ScheduledGraphHandle {
  /** 停止時に全ソースを安全に止めるためのリスト */
  sources: AudioScheduledSourceNode[];
  /** マスター出力ノード（レベルメーター接続用） */
  masterGain: GainNode;
  stopAll: () => void;
}

const FADE_SEC = 0.004; // クリックノイズ防止用の4msフェード
const MIN_FILTER_HZ = 20;
const MAX_FILTER_HZ = 20000;

const clampFreq = (f: number) => Math.max(MIN_FILTER_HZ, Math.min(MAX_FILTER_HZ, f));

/**
 * 対数スケール上で指定拍のフィルター周波数を補間算出
 */
function sampleAutomationFrequency(
  sortedPoints: AutomationPoint[],
  beat: number,
  defaultFreq: number
): number {
  if (sortedPoints.length === 0) return defaultFreq;
  if (beat <= sortedPoints[0].beat) return clampFreq(sortedPoints[0].frequency);
  const last = sortedPoints[sortedPoints.length - 1];
  if (beat >= last.beat) return clampFreq(last.frequency);

  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const a = sortedPoints[i];
    const b = sortedPoints[i + 1];
    if (beat >= a.beat && beat <= b.beat) {
      const span = b.beat - a.beat;
      if (span <= 1e-6) return clampFreq(b.frequency);
      const ratio = (beat - a.beat) / span;
      const fa = clampFreq(a.frequency);
      const fb = clampFreq(b.frequency);
      return clampFreq(fa * Math.pow(fb / fa, ratio));
    }
  }
  return defaultFreq;
}

/**
 * ハード〜ソフトクリッパー用のWaveShaperカーブ生成
 */
function createClipperCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 4096;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const effectiveDrive = Math.max(1.0, drive);
  const norm = Math.tanh(effectiveDrive);

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * effectiveDrive) / norm;
  }
  return curve;
}

/**
 * キックが鳴る拍に完全同期したダッキングエンベロープをGainNodeへスケジュール
 */
export function scheduleDuckingEnvelope(
  gainParam: AudioParam,
  kickBeats: number[],
  duckingAmount: number,
  releaseRatio: number,
  secPerBeat: number,
  options: ScheduleOptions
): void {
  const { startBeat, endBeat, baseTime } = options;
  gainParam.setValueAtTime(1.0, baseTime);

  if (duckingAmount <= 0.001 || kickBeats.length === 0) return;

  const minGain = Math.max(0.001, 1.0 - duckingAmount);
  const attackSec = 0.003;
  const releaseSec = Math.max(
    0.02,
    secPerBeat * Math.min(0.95, Math.max(0.15, releaseRatio))
  );

  const relevantBeats = kickBeats
    .filter((b) => b >= startBeat - 1 && b < endBeat)
    .sort((a, b) => a - b);

  let lastScheduledTime = baseTime;

  for (let i = 0; i < relevantBeats.length; i++) {
    const beat = relevantBeats[i];
    const nextBeat = relevantBeats[i + 1];
    const hitTime = baseTime + (beat - startBeat) * secPerBeat;
    const endTime = baseTime + (endBeat - startBeat) * secPerBeat;

    const maxReleaseEnd =
      nextBeat !== undefined
        ? Math.min(endTime, baseTime + (nextBeat - startBeat) * secPerBeat - 0.001)
        : endTime;

    const releaseEnd = Math.min(hitTime + attackSec + releaseSec, maxReleaseEnd);

    if (hitTime < baseTime) {
      if (releaseEnd > baseTime) {
        const progress = (baseTime - (hitTime + attackSec)) / releaseSec;
        const currentGain =
          minGain + (1.0 - minGain) * Math.min(1, Math.max(0, progress));
        gainParam.setValueAtTime(currentGain, baseTime);
        gainParam.linearRampToValueAtTime(1.0, releaseEnd);
        lastScheduledTime = releaseEnd;
      }
      continue;
    }

    if (hitTime < lastScheduledTime) continue;

    const dropStart = Math.max(lastScheduledTime, hitTime - 0.001);
    const dropBottom = Math.min(hitTime + attackSec, releaseEnd);

    gainParam.setValueAtTime(1.0, dropStart);
    gainParam.linearRampToValueAtTime(minGain, dropBottom);
    if (releaseEnd > dropBottom) {
      gainParam.linearRampToValueAtTime(1.0, releaseEnd);
    }
    lastScheduledTime = releaseEnd;
  }
}

/**
 * Stemトラックのフィルターオートメーションをスケジュール（再生＆WAV書出共通）
 */
function scheduleFilterAutomation(
  filter: BiquadFilterNode,
  track: StemTrack,
  secPerBeat: number,
  options: ScheduleOptions
): void {
  const { startBeat, endBeat, baseTime } = options;
  const defaultFreq = track.filterType === 'highpass' ? MIN_FILTER_HZ : MAX_FILTER_HZ;

  const rawSorted = [...track.filterAutomation].sort((a, b) => a.beat - b.beat);
  const points: AutomationPoint[] = [];
  for (const pt of rawSorted) {
    const prev = points[points.length - 1];
    if (prev && Math.abs(pt.beat - prev.beat) < 1e-4) {
      points[points.length - 1] = { beat: pt.beat, frequency: clampFreq(pt.frequency) };
    } else {
      points.push({ beat: pt.beat, frequency: clampFreq(pt.frequency) });
    }
  }

  if (points.length === 0) {
    filter.frequency.setValueAtTime(defaultFreq, baseTime);
    return;
  }

  const startFreq = sampleAutomationFrequency(points, startBeat, defaultFreq);
  filter.frequency.setValueAtTime(startFreq, baseTime);

  let lastTime = baseTime;
  let lastBeatScheduled = startBeat;

  for (const pt of points) {
    if (pt.beat <= startBeat) continue;
    if (pt.beat > endBeat) break;

    const t = baseTime + (pt.beat - startBeat) * secPerBeat;
    const freq = clampFreq(pt.frequency);
    if (t > lastTime + 1e-5) {
      filter.frequency.exponentialRampToValueAtTime(freq, t);
      lastTime = t;
      lastBeatScheduled = pt.beat;
    } else {
      filter.frequency.setValueAtTime(freq, lastTime);
    }
  }

  const hasPointAfterEnd = points.some((p) => p.beat > endBeat);
  if (hasPointAfterEnd && endBeat > lastBeatScheduled + 1e-5) {
    const endTime = baseTime + (endBeat - startBeat) * secPerBeat;
    const endFreq = sampleAutomationFrequency(points, endBeat, defaultFreq);
    if (endTime > lastTime + 1e-5) {
      filter.frequency.exponentialRampToValueAtTime(endFreq, endTime);
    }
  }
}

/**
 * プロジェクト全体の音声グラフを構築・スケジュールする中核関数
 */
export function scheduleProjectGraph(
  ctx: BaseAudioContext,
  project: RemixProject,
  cache: AudioBufferCache,
  options: ScheduleOptions
): ScheduledGraphHandle {
  const sources: AudioScheduledSourceNode[] = [];
  const secPerBeat = 60 / project.bpm;
  const { startBeat, endBeat, baseTime } = options;

  // --- 1. マスターバス構築（Clipper -> Limiter -> MasterGain -> Destination） ---
  const masterInput = ctx.createGain();
  masterInput.gain.value = 1.0;

  const clipper = ctx.createWaveShaper();
  clipper.curve = createClipperCurve(project.master.clipperDrive);
  clipper.oversample = '4x';

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = project.master.limiterThresholdDb;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;

  const masterGain = ctx.createGain();
  masterGain.gain.value = project.master.volume;

  masterInput.connect(clipper);
  clipper.connect(limiter);
  limiter.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Solo判定
  const anySolo =
    project.kickTrack.solo ||
    project.stemTracks.some((t) => t.solo) ||
    project.vocalChopTrack.solo;

  const isTrackAudible = (muted: boolean, solo: boolean) => {
    if (anySolo) return solo;
    return !muted;
  };

  // ダッキング基準拍（キックが実際に鳴る拍リスト）
  const activeKickBeats =
    !project.kickTrack.muted && project.kickTrack.steps.length > 0
      ? Array.from(new Set(project.kickTrack.steps.map((s) => s.beat))).sort(
          (a, b) => a - b
        )
      : [];

  // --- 2. Stemトラックのスケジュール ---
  for (const track of project.stemTracks) {
    if (!isTrackAudible(track.muted, track.solo)) continue;

    const trackVolumeNode = ctx.createGain();
    trackVolumeNode.gain.value = track.volume;

    const duckingNode = ctx.createGain();
    scheduleDuckingEnvelope(
      duckingNode.gain,
      activeKickBeats,
      track.duckingAmount,
      track.duckingReleaseRatio,
      secPerBeat,
      options
    );

    let trackInputNode: AudioNode = duckingNode;

    if (track.filterEnabled) {
      const filter = ctx.createBiquadFilter();
      filter.type = track.filterType;
      filter.Q.value = 0.85;
      scheduleFilterAutomation(filter, track, secPerBeat, options);
      filter.connect(duckingNode);
      trackInputNode = filter;
    }

    duckingNode.connect(trackVolumeNode);
    trackVolumeNode.connect(masterInput);

    for (const clip of track.clips) {
      const clipEndBeat = clip.startBeat + clip.durationBeats;
      if (clipEndBeat <= startBeat || clip.startBeat >= endBeat) continue;

      const buffer = cache.getBuffer(clip.fileId);
      if (!buffer) continue;

      const playStartBeat = Math.max(startBeat, clip.startBeat);
      const playEndBeat = Math.min(endBeat, clipEndBeat);
      const playDurationSec = (playEndBeat - playStartBeat) * secPerBeat;
      if (playDurationSec <= 0.001) continue;

      const bpmRatio = clip.sourceBpm ? project.bpm / clip.sourceBpm : 1.0;
      const pitchRatio = Math.pow(2, clip.pitchSemitones / 12);
      const playbackRate = bpmRatio * pitchRatio;

      const skippedTimelineSec = (playStartBeat - clip.startBeat) * secPerBeat;
      const bufferOffsetSec = clip.offsetSec + skippedTimelineSec * playbackRate;
      if (bufferOffsetSec >= buffer.duration) continue;

      const when = baseTime + (playStartBeat - startBeat) * secPerBeat;
      const maxRemainingTimelineSec =
        (buffer.duration - bufferOffsetSec) / playbackRate;
      const actualPlaySec = Math.min(playDurationSec, maxRemainingTimelineSec);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate;

      const clipGain = ctx.createGain();
      const fade = Math.min(FADE_SEC, actualPlaySec / 2);
      clipGain.gain.setValueAtTime(0, when);
      clipGain.gain.linearRampToValueAtTime(clip.gain, when + fade);
      clipGain.gain.setValueAtTime(clip.gain, when + actualPlaySec - fade);
      clipGain.gain.linearRampToValueAtTime(0, when + actualPlaySec);

      src.connect(clipGain);
      clipGain.connect(trackInputNode);

      src.start(when, bufferOffsetSec);
      src.stop(when + actualPlaySec + 0.002);
      sources.push(src);
    }
  }

  // --- 3. Kick専用トラックのスケジュール（モノフォニック発音＋パンチ分離対応） ---
  const kickTrack = project.kickTrack;
  if (isTrackAudible(kickTrack.muted, kickTrack.solo)) {
    const tailBuffer = cache.getBuffer(kickTrack.kickFileId);
    const punchBuffer = cache.getBuffer(kickTrack.punchFileId);

    if (tailBuffer) {
      const kickBus = ctx.createGain();
      kickBus.gain.value = kickTrack.volume;
      kickBus.connect(masterInput);

      const sortedSteps = [...kickTrack.steps]
        .filter((s) => s.beat >= startBeat && s.beat < endBeat)
        .sort((a, b) => a.beat - b.beat);

      for (let i = 0; i < sortedSteps.length; i++) {
        const step = sortedSteps[i];
        const nextStep = sortedSteps[i + 1];
        const when = baseTime + (step.beat - startBeat) * secPerBeat;
        const pitchRate = Math.pow(2, step.semitoneOffset / 12);

        const maxTimelineEnd =
          nextStep !== undefined
            ? baseTime + (nextStep.beat - startBeat) * secPerBeat
            : baseTime + (endBeat - startBeat) * secPerBeat;

        const naturalDurSec = tailBuffer.duration / pitchRate;
        const stopTime = Math.min(when + naturalDurSec, maxTimelineEnd);
        const playDur = stopTime - when;
        if (playDur <= 0.002) continue;

        const stepGain = ctx.createGain();
        stepGain.gain.setValueAtTime(step.velocity, when);
        const chokeFade = Math.min(0.005, playDur * 0.25);
        stepGain.gain.setValueAtTime(step.velocity, stopTime - chokeFade);
        stepGain.gain.linearRampToValueAtTime(0, stopTime);
        stepGain.connect(kickBus);

        const tailSrc = ctx.createBufferSource();
        tailSrc.buffer = tailBuffer;
        tailSrc.playbackRate.value = pitchRate;
        tailSrc.connect(stepGain);
        tailSrc.start(when);
        tailSrc.stop(stopTime + 0.002);
        sources.push(tailSrc);

        if (punchBuffer) {
          const punchSrc = ctx.createBufferSource();
          punchSrc.buffer = punchBuffer;
          punchSrc.playbackRate.value = 1.0;
          punchSrc.connect(stepGain);
          punchSrc.start(when);
          punchSrc.stop(Math.min(when + punchBuffer.duration, stopTime) + 0.002);
          sources.push(punchSrc);
        }
      }
    }
  }

  // --- 4. Builtin Synth / FX トラックのスケジュール ---
  const builtinTrack = project.builtinTrack;
  if (
    isTrackAudible(builtinTrack.muted, false) &&
    builtinTrack.events.length > 0
  ) {
    const builtinVolumeNode = ctx.createGain();
    builtinVolumeNode.gain.value = builtinTrack.volume;

    const builtinDuckingNode = ctx.createGain();
    scheduleDuckingEnvelope(
      builtinDuckingNode.gain,
      activeKickBeats,
      builtinTrack.duckingAmount,
      0.58,
      secPerBeat,
      options
    );

    builtinDuckingNode.connect(builtinVolumeNode);
    builtinVolumeNode.connect(masterInput);

    scheduleBuiltinEvents(
      ctx,
      builtinTrack.events,
      builtinDuckingNode,
      project.bpm,
      options,
      sources
    );
  }

  // --- 5. Vocal Chop 専用トラックのスケジュール（Phase 4: HPF250Hz〜 -> 強コンプ -> 深めIRリバーブ -> 拍同期ダッキング） ---
  const vocalChopTrack = project.vocalChopTrack;
  if (
    isTrackAudible(vocalChopTrack.muted, vocalChopTrack.solo) &&
    vocalChopTrack.sourceFileId &&
    vocalChopTrack.steps.length > 0
  ) {
    const vocalVolumeNode = ctx.createGain();
    vocalVolumeNode.gain.value = vocalChopTrack.volume;

    const vocalDuckingNode = ctx.createGain();
    scheduleDuckingEnvelope(
      vocalDuckingNode.gain,
      activeKickBeats,
      vocalChopTrack.duckingAmount,
      0.6,
      secPerBeat,
      options
    );

    vocalDuckingNode.connect(vocalVolumeNode);
    vocalVolumeNode.connect(masterInput);

    scheduleVocalChopTrack(
      ctx,
      vocalChopTrack,
      cache,
      project.bpm,
      options,
      vocalDuckingNode,
      sources
    );
  }

  return {
    sources,
    masterGain,
    stopAll: () => {
      for (const src of sources) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // 既に停止済みのソースは無視
        }
      }
      masterGain.disconnect();
    },
  };
}