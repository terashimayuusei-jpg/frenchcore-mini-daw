import type { RemixProject, VocalSlice } from '../types/project';
import { audioBufferCache } from './AudioBufferCache';
import { scheduleProjectGraph, type ScheduledGraphHandle } from './RenderGraph';
import { triggerVocalSlicePreview } from './VocalChopEngine';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private activeHandle: ScheduledGraphHandle | null = null;
  private activePreviewHandle: { stop: () => void } | null = null;
  private loopTimerId: number | null = null;

  private isPlayingState = false;
  private playStartContextTime = 0;
  private playStartBeat = 0;
  private currentBpm = 200;

  getContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 48000 });
    }
    return this.ctx;
  }

  get isPlaying(): boolean {
    return this.isPlayingState;
  }

  /**
   * 現在の再生位置（拍）を返す（requestAnimationFrameから60fpsで参照可能）
   */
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
    const lookaheadSec = 0.04; // 40ms先読みでスケジュール揺らぎを防止
    const baseTime = ctx.currentTime + lookaheadSec;

    this.currentBpm = project.bpm;
    this.playStartBeat = startBeat;
    this.playStartContextTime = baseTime;
    this.isPlayingState = true;

    this.activeHandle = scheduleProjectGraph(ctx, project, audioBufferCache, {
      startBeat,
      endBeat,
      baseTime,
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

  /**
   * ボーカルチョップ用スライスの単発試聴（UIとAudioNodeの分離を維持）
   */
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