import { resolveTrackMix, type TrackMixSettings } from '../types/project';

export interface ChannelStripNodes {
  input: GainNode;
  output: GainNode;
  applySettings: (settings?: Partial<TrackMixSettings>, immediate?: boolean) => void;
  dispose: () => void;
}

const SMOOTH_TC = 0.015; // 15ms

export function createChannelStrip(
  ctx: BaseAudioContext,
  initialSettings?: Partial<TrackMixSettings>
): ChannelStripNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // Low Cut 用の Dry / Wet 分岐（OFF時の位相回転を完全にゼロにする）
  const lowCutDry = ctx.createGain();
  const lowCutWet = ctx.createGain();
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.Q.value = 0.707;

  const eqSum = ctx.createGain();

  // 2バンド簡易トーンEQ
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 120;

  const highShelf = ctx.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 8000;

  // ステレオパン
  const panner = ctx.createStereoPanner();

  // 接続: input -> (Dry | Highpass->Wet) -> eqSum -> LowShelf -> HighShelf -> Pan -> output
  input.connect(lowCutDry);
  lowCutDry.connect(eqSum);

  input.connect(highpass);
  highpass.connect(lowCutWet);
  lowCutWet.connect(eqSum);

  eqSum.connect(lowShelf);
  lowShelf.connect(highShelf);
  highShelf.connect(panner);
  panner.connect(output);

  const setParam = (param: AudioParam, value: number, immediate: boolean) => {
    const now = ctx.currentTime;
    if (immediate) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(value, now);
    } else {
      param.setTargetAtTime(value, now, SMOOTH_TC);
    }
  };

  const applySettings = (
    raw?: Partial<TrackMixSettings>,
    immediate = false
  ) => {
    const s = resolveTrackMix(raw);
    const lowCutActive = !s.eqBypass && s.lowCutHz > 20;

    setParam(highpass.frequency, Math.max(20, s.lowCutHz), immediate);
    setParam(lowCutWet.gain, lowCutActive ? 1 : 0, immediate);
    setParam(lowCutDry.gain, lowCutActive ? 0 : 1, immediate);

    setParam(lowShelf.gain, s.eqBypass ? 0 : s.lowGainDb, immediate);
    setParam(highShelf.gain, s.eqBypass ? 0 : s.highGainDb, immediate);
    setParam(panner.pan, s.pan, immediate);
  };

  // 初期値を即時反映
  applySettings(initialSettings, true);

  const dispose = () => {
    input.disconnect();
    lowCutDry.disconnect();
    lowCutWet.disconnect();
    highpass.disconnect();
    eqSum.disconnect();
    lowShelf.disconnect();
    highShelf.disconnect();
    panner.disconnect();
    output.disconnect();
  };

  return { input, output, applySettings, dispose };
}