
import { audioBufferCache } from './AudioBufferCache';
import { scheduleProjectGraph, type ScheduledGraphHandle } from './RenderGraph';
import { triggerVocalSlicePreview } from './VocalChopEngine';
import type { RemixProject, TrackMixSettings, VocalSlice } from '../types/project';

export interface MasterMeterLevels {
  peakL: number;
  peakR: number;
  clipped: boolean;
}

const METER_FFT_SIZE = 1024;
const CLIP_THRESHOLD = 0.992;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private activeHandle: ScheduledGraphHandle | null = null;
  private activePreviewHandle: { stop: () => void } | null = null;
  private loopTimerId: number | null = null;

  // 常設マスターメータリングノード群
  private meterBus: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private meterBufL = new Float32Array(new ArrayBuffer(METER_FFT_SIZE * 4));
  private meterBufR = new Float32Array(new ArrayBuffer(METER_FFT_SIZE * 4));
  private clippedLatched = false;

  private isPlayingState = false;
  private playStartContextTime = 0;
  private playStartBeat = 0;
  private currentBpm = 200;

  getContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 48000 });
      this.initMeterChain(this.ctx);
    }
    return this.ctx;
  }

  private initMeterChain(ctx: AudioContext): void {
    const bus = ctx.createGain();
    bus.gain.value = 1.0;

    const splitter = ctx.createChannelSplitter(2);
    const analyserL = ctx.createAnalyser();
    const analyserR = ctx.createAnalyser();
    analyserL.fftSize = METER_FFT_SIZE;
    analyserR.fftSize = METER_FFT_SIZE;
    analyserL.smoothingTimeConstant = 0;
    analyserR.smoothingTimeConstant = 0;

    bus.connect(ctx.destination);
    bus.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);

    this.meterBus = bus;
    this.analyserL = analyserL;
    this.analyserR = analyserR;
  }

  get isPlaying(): boolean {
    return this.isPlayingState;
  }

  /**
   * マスターバスのリアルタイムL/Rピーク値とクリッピング状態を返す（60fps Canvas描画用）
   */
  getMasterMeterLevels(): MasterMeterLevels {
    if (!this.analyserL || !this.analyserR) {
      return { peakL: 0, peakR: 0, clipped: this.clippedLatched };
    }

    this.analyserL.getFloatTimeDomainData(this.meterBufL);
    this.analyserR.getFloatTimeDomainData(this.meterBufR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < METER_FFT_SIZE; i++) {
      const absL = Math.abs(this.meterBufL[i]);
      const absR = Math.abs(this.meterBufR[i]);
      if (absL > peakL) peakL = absL;
      if (absR > peakR) peakR = absR;
    }

    if (peakL >= CLIP_THRESHOLD || peakR >= CLIP_THRESHOLD) {
      this.clippedLatched = true;
    }

    return { peakL, peakR, clipped: this.clippedLatched };
  }

  resetClipIndicator(): void {
    this.clippedLatched = false;
  }

  getCurrentBeat(): number {
    if (!this.isPlayingState || !this.ctx) {
      return this.playStartBeat;
    }
    const elapsedSec = Math.max(0, this.ctx.currentTime - this.playStartContextTime);
    const secPerBeat = 60 / this.currentBpm;
    return this.playStartBeat + elapsedSec / secPerBeat;
  }

  async play(project: RemixProject, fromBeat?: number): Promise<void> {
    const ctx = this.getContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.stopPreview();
    this.stopInternal();

    const startBeat = fromBeat ?? this.playStartBeat;
    const totalBeats = project.totalBars * 4;
    const useLoop =
      project.loopEnabled &&
      project.loopEndBeat > project.loopStartBeat &&
      startBeat < project.loopEndBeat;

    const endBeat = useLoop ? project.loopEndBeat : totalBeats;
    const lookaheadSec = 0.04;
    const baseTime = ctx.currentTime + lookaheadSec;

    this.currentBpm = project.bpm;
    this.playStartBeat = startBeat;
    this.playStartContextTime = baseTime;
    this.isPlayingState = true;

    this.activeHandle = scheduleProjectGraph(ctx, project, audioBufferCache, {
      startBeat,
      endBeat,
      baseTime,
      destinationNode: this.meterBus ?? undefined,
    });

    const segmentDurationMs =
      ((endBeat - startBeat) * (60 / project.bpm) + lookaheadSec) * 1000;

    this.loopTimerId = window.setTimeout(() => {
      if (!this.isPlayingState) return;
      if (useLoop) {
        void this.play(project, project.loopStartBeat);
      } else {
        this.stop();
      }
    }, Math.max(20, segmentDurationMs - 15));
  }

  async previewVocalSlice(
    project: RemixProject,
    slice: VocalSlice,
    overrideSemitone = 0,
    velocity = 1.0
  ): Promise<void> {
    const ctx = this.getContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stopPreview();
    this.activePreviewHandle = triggerVocalSlicePreview(
      ctx,
      project.vocalChopTrack,
      audioBufferCache,
      slice,
      overrideSemitone,
      velocity
    );
  }

  stopPreview(): void {
    if (this.activePreviewHandle) {
      this.activePreviewHandle.stop();
      this.activePreviewHandle = null;
    }
  }

  pause(): void {
    if (!this.isPlayingState) return;
    this.playStartBeat = this.getCurrentBeat();
    this.stopInternal();
  }

  stop(resetBeat = 0): void {
    this.stopPreview();
    this.stopInternal();
    this.playStartBeat = resetBeat;
  }

  seek(beat: number, project?: RemixProject): void {
    const clampedBeat = Math.max(0, beat);
    if (this.isPlayingState && project) {
      void this.play(project, clampedBeat);
    } else {
      this.playStartBeat = clampedBeat;
    }
  }

  /**
   * 再生中のトラックEQ・Panをリアルタイムに反映する
   */
  updateTrackMix(trackKey: string, settings: TrackMixSettings): void {
    const strip = this.activeHandle?.channelStrips.get(trackKey);
    if (strip) {
      strip.applySettings(settings, false);
    }
  }
  private stopInternal(): void {
    if (this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
    }
    if (this.activeHandle) {
      this.activeHandle.stopAll();
      this.activeHandle = null;
    }
    this.isPlayingState = false;
  }
}

export const audioEngine = new AudioEngine();