import type {
  AutomationPoint,
  BuiltinEventType,
  RemixProject,
  SidechainCurve,
  SidechainMode,
  StemTrack,
} from '../types/project';
import { resolveLeadTrack, scheduleLeadTrack } from './LeadSynthEngine';
import { resolveBassTrack, scheduleBassTrack } from './BassSynthEngine';
import { resolveKickSlots, resolveOneShotTrack } from '../store/useProjectStore';
import type { AudioBufferCache } from './AudioBufferCache';
import { scheduleOneShotTrack } from './OneShotEngine';
import { scheduleBuiltinEvents } from './SynthPresets';
import { getClipStretchDescriptor } from './TimeStretch';
import { scheduleVocalChopTrack } from './VocalChopEngine';
import { createChannelStrip, type ChannelStripNodes } from './ChannelStrip';

export interface ScheduleOptions {
  /** 再生・書き出し開始位置（拍） */
  startBeat: number;
  /** 再生・書き出し終了位置（拍） */
  endBeat: number;
  /** AudioContext上の基準開始時刻（秒）。Offline時は0 */
  baseTime: number;
  /** 任意の接続先ノード（リアルタイム再生時のメーターバス用。省略時は ctx.destination） */
  destinationNode?: AudioNode;
}

export interface ScheduledGraphHandle {
  sources: AudioScheduledSourceNode[];
  masterGain: GainNode;
  /** トラックキーごとの EQ & Pan ストリップ（リアルタイム操作用） */
  channelStrips: Map<string, ChannelStripNodes>;
  stopAll: () => void;
}

const FADE_SEC = 0.004;
const MIN_FILTER_HZ = 20;
const MAX_FILTER_HZ = 20000;

const clampFreq = (f: number) => Math.max(MIN_FILTER_HZ, Math.min(MAX_FILTER_HZ, f));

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

export function getSidechainTriggerBeats(
  kickBeats: number[],
  mode: SidechainMode | undefined,
  startBeat: number,
  endBeat: number
): number[] {
  if (mode === '4on4') {
    const beats: number[] = [];
    const first = Math.max(0, Math.floor(startBeat) - 1);
    const last = Math.ceil(endBeat);
    for (let b = first; b < last; b += 1) {
      beats.push(b);
    }
    return beats;
  }
  return kickBeats;
}

export function scheduleDuckingEnvelope(
  gainParam: AudioParam,
  kickBeats: number[],
  duckingAmount: number,
  releaseRatio: number,
  secPerBeat: number,
  options: ScheduleOptions,
  curve: SidechainCurve = 'smooth'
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
  const holdSec = curve === 'punch' ? Math.min(0.014, releaseSec * 0.22) : 0;
  const exp = curve === 'punch' ? 1.85 : curve === 'smooth' ? 0.68 : 1.0;

  const scheduleCurve = (fromTime: number, toTime: number, startFrac: number) => {
    if (toTime <= fromTime + 0.0005) return;
    if (curve === 'linear') {
      gainParam.linearRampToValueAtTime(1.0, toTime);
      return;
    }
    const steps = 6;
    for (let s = 1; s <= steps; s++) {
      const frac = startFrac + (1 - startFrac) * (s / steps);
      const t = fromTime + (toTime - fromTime) * (s / steps);
      const val = minGain + (1.0 - minGain) * Math.pow(frac, exp);
      gainParam.linearRampToValueAtTime(val, t);
    }
  };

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

    const releaseEnd = Math.min(hitTime + attackSec + holdSec + releaseSec, maxReleaseEnd);

    if (hitTime < baseTime) {
      if (releaseEnd > baseTime) {
        const holdEnd = Math.min(hitTime + attackSec + holdSec, releaseEnd);
        if (baseTime <= holdEnd) {
          gainParam.setValueAtTime(minGain, baseTime);
          if (holdEnd > baseTime + 0.0005) {
            gainParam.setValueAtTime(minGain, holdEnd);
          }
          scheduleCurve(Math.max(baseTime, holdEnd), releaseEnd, 0);
        } else {
          const totalCurveDur = Math.max(0.001, releaseEnd - holdEnd);
          const p0 = Math.min(1, Math.max(0, (baseTime - holdEnd) / totalCurveDur));
          const currentGain = minGain + (1.0 - minGain) * Math.pow(p0, exp);
          gainParam.setValueAtTime(currentGain, baseTime);
          scheduleCurve(baseTime, releaseEnd, p0);
        }
        lastScheduledTime = releaseEnd;
      }
      continue;
    }

    if (hitTime < lastScheduledTime) continue;

    const dropStart = Math.max(lastScheduledTime, hitTime - 0.001);
    const dropBottom = Math.min(hitTime + attackSec, releaseEnd);
    const holdEnd = Math.min(dropBottom + holdSec, releaseEnd);

    if (dropStart > lastScheduledTime + 0.0005) {
      gainParam.setValueAtTime(1.0, dropStart);
    }
    gainParam.linearRampToValueAtTime(minGain, dropBottom);
    if (holdEnd > dropBottom + 0.0005) {
      gainParam.setValueAtTime(minGain, holdEnd);
    }
    if (releaseEnd > holdEnd + 0.0005) {
      scheduleCurve(holdEnd, releaseEnd, 0);
    }
    lastScheduledTime = releaseEnd;
  }
}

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

export function scheduleProjectGraph(
  ctx: BaseAudioContext,
  project: RemixProject,
  cache: AudioBufferCache,
  options: ScheduleOptions
): ScheduledGraphHandle {
  const sources: AudioScheduledSourceNode[] = [];
  const channelStrips = new Map<string, ChannelStripNodes>();
  const secPerBeat = 60 / project.bpm;
  const { startBeat, endBeat, baseTime, destinationNode } = options;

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
  masterGain.connect(destinationNode ?? ctx.destination);

  // 各トラック出力と masterInput の間に EQ & Pan ストリップを挟む共通ヘルパー
  const attachTrackStrip = (
    trackKey: string,
    trackOutputNode: AudioNode,
    destination: AudioNode
  ) => {
    const strip = createChannelStrip(ctx, project.trackMix?.[trackKey]);
    trackOutputNode.connect(strip.input);
    strip.output.connect(destination);
    channelStrips.set(trackKey, strip);
    return strip;
  };

  const oneShotTrack = resolveOneShotTrack(project.oneShotTrack);
  const leadTrack = resolveLeadTrack(project.leadTrack);
  const bassTrack = resolveBassTrack(project.bassTrack); // ★Step 3 追加

  const anySolo =
    project.kickTrack.solo ||
    project.stemTracks.some((t) => t.solo) ||
    project.vocalChopTrack.solo ||
    oneShotTrack.solo ||
    leadTrack.solo ||
    bassTrack.solo; // ★Step 3 追加

  const isTrackAudible = (muted: boolean, solo: boolean) => {
    if (anySolo) return solo;
    return !muted;
  };

  const activeKickSteps = !project.kickTrack.muted ? project.kickTrack.steps : [];
  const activeKickBeats =
    activeKickSteps.length > 0
      ? Array.from(new Set(activeKickSteps.map((s) => s.beat))).sort((a, b) => a - b)
      : [];

  // --- 2. Stemトラックのスケジュール ---
  for (const track of project.stemTracks) {
    if (!isTrackAudible(track.muted, track.solo)) continue;

    const trackVolumeNode = ctx.createGain();
    trackVolumeNode.gain.value = track.volume;

    const duckingNode = ctx.createGain();
    const stemTriggerBeats = getSidechainTriggerBeats(
      activeKickBeats,
      track.duckingMode,
      startBeat,
      endBeat
    );
    scheduleDuckingEnvelope(
      duckingNode.gain,
      stemTriggerBeats,
      track.duckingAmount,
      track.duckingReleaseRatio,
      secPerBeat,
      options,
      track.duckingCurve ?? 'smooth'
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
    attachTrackStrip(track.id, trackVolumeNode, masterInput);

    for (const clip of track.clips) {
      const clipEndBeat = clip.startBeat + clip.durationBeats;
      if (clipEndBeat <= startBeat || clip.startBeat >= endBeat) continue;

      const origBuffer = cache.getBuffer(clip.fileId);
      if (!origBuffer) continue;

      const playStartBeat = Math.max(startBeat, clip.startBeat);
      const playEndBeat = Math.min(endBeat, clipEndBeat);
      const playDurationSec = (playEndBeat - playStartBeat) * secPerBeat;
      if (playDurationSec <= 0.001) continue;

      const skippedTimelineSec = (playStartBeat - clip.startBeat) * secPerBeat;
      const stretchDesc = getClipStretchDescriptor(clip, project.bpm);
      const stretchedBuffer = stretchDesc.needsStretch
        ? cache.getStretchedBuffer(stretchDesc.cacheKey)
        : null;

      let bufferToPlay: AudioBuffer;
      let playbackRate: number;
      let bufferOffsetSec: number;

      if (stretchedBuffer) {
        bufferToPlay = stretchedBuffer;
        playbackRate = 1.0;
        bufferOffsetSec = clip.offsetSec / stretchDesc.rate + skippedTimelineSec;
      } else {
        const bpmRatio = clip.sourceBpm ? project.bpm / clip.sourceBpm : 1.0;
        const pitchRatio = Math.pow(2, clip.pitchSemitones / 12);
        bufferToPlay = origBuffer;
        playbackRate =
          clip.stretchMode === 'preserve-pitch' ? bpmRatio : bpmRatio * pitchRatio;
        bufferOffsetSec = clip.offsetSec + skippedTimelineSec * playbackRate;
      }

      if (bufferOffsetSec >= bufferToPlay.duration) continue;

      const when = baseTime + (playStartBeat - startBeat) * secPerBeat;
      const maxRemainingTimelineSec =
        (bufferToPlay.duration - bufferOffsetSec) / playbackRate;
      const actualPlaySec = Math.min(playDurationSec, maxRemainingTimelineSec);
      if (actualPlaySec <= 0.001) continue;

      const src = ctx.createBufferSource();
      src.buffer = bufferToPlay;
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

  // --- 3. Kick専用トラック ---
  const kickTrack = project.kickTrack;
  if (isTrackAudible(kickTrack.muted, kickTrack.solo)) {
    const resolvedSlots = resolveKickSlots(kickTrack);
    const slotMap = new Map(resolvedSlots.map((slot) => [slot.id, slot]));
    const punchBuffer = cache.getBuffer(kickTrack.punchFileId);

    const hasAnyKickBuffer = resolvedSlots.some(
      (slot) => slot.fileId && cache.getBuffer(slot.fileId)
    );

    if (hasAnyKickBuffer) {
      const kickBus = ctx.createGain();
      kickBus.gain.value = kickTrack.volume;
      attachTrackStrip('kick', kickBus, masterInput);

      const sortedSteps = [...kickTrack.steps]
        .filter((s) => s.beat >= startBeat && s.beat < endBeat)
        .sort((a, b) => a.beat - b.beat);

      for (let i = 0; i < sortedSteps.length; i++) {
        const step = sortedSteps[i];
        const nextStep = sortedSteps[i + 1];

        const slot = slotMap.get(step.slotId ?? 'A') ?? slotMap.get('A');
        const tailBuffer = cache.getBuffer(slot?.fileId ?? null);
        if (!tailBuffer) continue;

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

        const stepAmp = Math.max(0, step.velocity) * (slot?.gain ?? 1.0);
        if (stepAmp <= 0.001) continue;

        const stepGain = ctx.createGain();
        const attackFade = Math.min(0.002, playDur * 0.15);
        const chokeFade = Math.min(0.005, playDur * 0.25);

        stepGain.gain.setValueAtTime(0, when);
        stepGain.gain.linearRampToValueAtTime(stepAmp, when + attackFade);
        stepGain.gain.setValueAtTime(
          stepAmp,
          Math.max(when + attackFade, stopTime - chokeFade)
        );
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

  // --- 4. Builtin Synth / FX トラック（レーン別サイドチェイン対応） ---
  const builtinTrack = project.builtinTrack;
  if (
    isTrackAudible(builtinTrack.muted, false) &&
    builtinTrack.events.length > 0
  ) {
    const builtinVolumeNode = ctx.createGain();
    builtinVolumeNode.gain.value = builtinTrack.volume;
    attachTrackStrip('builtin', builtinVolumeNode, masterInput);

    const builtinTriggerBeats = getSidechainTriggerBeats(
      activeKickBeats,
      builtinTrack.duckingMode,
      startBeat,
      endBeat
    );
    const builtinRelease = builtinTrack.duckingReleaseRatio ?? 0.58;
    const builtinCurve = builtinTrack.duckingCurve ?? 'smooth';

    const BUILTIN_LANE_TYPES: readonly BuiltinEventType[] = [
      'riser-noise',
      'impact',
      'snare-buildup',
      'offbeat-hat',
      'supersaw-chords',
    ];
    const laneDestinations: Partial<Record<BuiltinEventType, AudioNode>> = {};

    for (const laneType of BUILTIN_LANE_TYPES) {
      const defaultDuck =
        laneType === 'supersaw-chords' || laneType === 'riser-noise'
          ? builtinTrack.duckingAmount
          : 0;
      const laneDuck = builtinTrack.laneDucking?.[laneType] ?? defaultDuck;

      if (laneDuck > 0.001) {
        const laneDuckNode = ctx.createGain();
        scheduleDuckingEnvelope(
          laneDuckNode.gain,
          builtinTriggerBeats,
          laneDuck,
          builtinRelease,
          secPerBeat,
          options,
          builtinCurve
        );
        laneDuckNode.connect(builtinVolumeNode);
        laneDestinations[laneType] = laneDuckNode;
      } else {
        laneDestinations[laneType] = builtinVolumeNode;
      }
    }

    scheduleBuiltinEvents(
      ctx,
      builtinTrack.events,
      builtinVolumeNode,
      project.bpm,
      options,
      sources,
      builtinTrack.laneVolumes,
      builtinTrack.laneMuted,
      laneDestinations
    );
  }

  // --- 5. Vocal Chop 専用トラック ---
  const vocalChopTrack = project.vocalChopTrack;
  if (
    isTrackAudible(vocalChopTrack.muted, vocalChopTrack.solo) &&
    vocalChopTrack.sourceFileId &&
    vocalChopTrack.steps.length > 0
  ) {
    const vocalVolumeNode = ctx.createGain();
    vocalVolumeNode.gain.value = vocalChopTrack.volume;

    const vocalDuckingNode = ctx.createGain();
    // 変更後
    const vocalTriggerBeats = getSidechainTriggerBeats(
      activeKickBeats,
      vocalChopTrack.duckingMode,
      startBeat,
      endBeat
    );
    scheduleDuckingEnvelope(
      vocalDuckingNode.gain,
      vocalTriggerBeats,
      vocalChopTrack.duckingAmount,
      vocalChopTrack.duckingReleaseRatio ?? 0.6,
      secPerBeat,
      options,
      vocalChopTrack.duckingCurve ?? 'smooth'
    );

    vocalDuckingNode.connect(vocalVolumeNode);
    attachTrackStrip('vocalChop', vocalVolumeNode, masterInput);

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

  // --- 6. One-Shot サンプラートラック ---
  if (
    isTrackAudible(oneShotTrack.muted, oneShotTrack.solo) &&
    oneShotTrack.events.length > 0
  ) {
    const oneShotVolumeNode = ctx.createGain();
    oneShotVolumeNode.gain.value = oneShotTrack.volume;

    const oneShotDuckingNode = ctx.createGain();
    // 変更後
    const oneShotTriggerBeats = getSidechainTriggerBeats(
      activeKickBeats,
      oneShotTrack.duckingMode,
      startBeat,
      endBeat
    );
    scheduleDuckingEnvelope(
      oneShotDuckingNode.gain,
      oneShotTriggerBeats,
      oneShotTrack.duckingAmount,
      oneShotTrack.duckingReleaseRatio ?? 0.55,
      secPerBeat,
      options,
      oneShotTrack.duckingCurve ?? 'smooth'
    );
    oneShotDuckingNode.connect(oneShotVolumeNode);
    attachTrackStrip('oneShot', oneShotVolumeNode, masterInput);

    scheduleOneShotTrack(
      ctx,
      oneShotTrack,
      oneShotDuckingNode,
      project.bpm,
      cache,
      options,
      sources
    );
  }

  // --- 7. Lead Synth トラック ---
  if (
    isTrackAudible(leadTrack.muted, leadTrack.solo) &&
    leadTrack.notes.length > 0
  ) {
    const leadVolumeNode = ctx.createGain();
    leadVolumeNode.gain.value = leadTrack.volume;

    const leadDuckingNode = ctx.createGain();
    // 変更後
    const leadTriggerBeats = getSidechainTriggerBeats(
      activeKickBeats,
      leadTrack.duckingMode,
      startBeat,
      endBeat
    );
    scheduleDuckingEnvelope(
      leadDuckingNode.gain,
      leadTriggerBeats,
      leadTrack.duckingAmount,
      leadTrack.duckingReleaseRatio ?? 0.56,
      secPerBeat,
      options,
      leadTrack.duckingCurve ?? 'smooth'
    );

    leadDuckingNode.connect(leadVolumeNode);
    attachTrackStrip('lead', leadVolumeNode, masterInput);

    scheduleLeadTrack(
      ctx,
      leadTrack,
      leadDuckingNode,
      project.bpm,
      options,
      sources
    );
  }

  // --- 8. Bass Synth トラック（★Step 3 追加） ---
  if (
    isTrackAudible(bassTrack.muted, bassTrack.solo) &&
    bassTrack.notes.length > 0
  ) {
    const bassVolumeNode = ctx.createGain();
    bassVolumeNode.gain.value = bassTrack.volume;
    attachTrackStrip('bass', bassVolumeNode, masterInput);

    scheduleBassTrack(
      ctx,
      bassTrack,
      bassVolumeNode,
      project.bpm,
      options,
      sources,
      activeKickSteps
    );
  }

  return {
    sources,
    masterGain,
    channelStrips,
    stopAll: () => {
      for (const src of sources) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // 既に停止済みのソースは無視
        }
      }
      for (const strip of channelStrips.values()) {
        try {
          strip.dispose();
        } catch {
          // 既に切断済みのノードは無視
        }
      }
      channelStrips.clear();
      masterGain.disconnect();
    },
  };
}