export type StretchMode = 'repitch' | 'preserve-pitch';
export type FilterType = 'highpass' | 'lowpass';
export type HatPresetType = '909-open' | 'crisp-bright' | 'trashy-fc' | 'tight-closed';

export interface AutomationPoint {
  beat: number;
  frequency: number; // 20 ~ 20000 Hz
}

export interface AudioClip {
  id: string;
  fileId: string;
  name: string;
  sourceBpm: number | null; // nullの場合はストレッチ無し（単発FX等）
  stretchMode: StretchMode;
  pitchSemitones: number; // 追加ピッチ調整 (-12 ~ +12)
  formantCompensation?: boolean; // preserve-pitch時のボーカル向けフォルマント補正
  startBeat: number; // タイムライン上の開始拍
  offsetSec: number; // 元音源の開始トリム位置（秒）
  durationBeats: number; // タイムライン上の長さ（拍）
  gain: number; // クリップ個別ゲイン (0 ~ 2)
}

export interface StemTrack {
  id: string;
  name: string;
  color: string;
  volume: number; // 0 ~ 1.5
  muted: boolean;
  solo: boolean;
  duckingAmount: number; // 拍同期サイドチェインの深さ (0 ~ 1)
  duckingReleaseRatio: number; // 1拍に対する戻り長さ (0.2 ~ 0.9)
  filterType: FilterType;
  filterEnabled: boolean;
  filterAutomation: AutomationPoint[];
  clips: AudioClip[];
}

export interface KickSlot {
  id: string; // 'A' | 'B' | 'C' | 'D'
  label: string;
  color: string;
  fileId: string | null;
  gain: number; // スロット個別音量 (0 ~ 1.5)
}

export interface KickStep {
  beat: number; // 拍位置（0.25 / 0.125刻みで16分・32分ロール可）
  semitoneOffset: number; // ピッチ変化 (-12 ~ +12)
  velocity: number; // ステップ個別音量 (0 ~ 1)
  slotId?: string; // 使用するキックスロットID（未指定時は 'A'）
}

export interface KickTrack {
  kickFileId: string | null; // スロットAと同期（後方互換用）
  punchFileId: string | null; // 任意：パンチ分離書き出し対応用（ピッチ固定で同時発音）
  slots?: KickSlot[]; // 複数キックWAVスロット (A〜D)
  volume: number;
  muted: boolean;
  solo: boolean;
  steps: KickStep[];
}

export type BuiltinEventType =
  | 'riser-noise'
  | 'impact'
  | 'snare-buildup'
  | 'offbeat-hat'
  | 'supersaw-chords';

export interface BuiltinEvent {
  id: string;
  type: BuiltinEventType;
  startBeat: number;
  durationBeats: number;
  volume: number;
  params: {
    keyRoot?: number;
    scale?: 'minor' | 'major';
    progressionId?: string;
    maxDivision?: 8 | 16 | 32;
    pitchRiseSemitones?: number;
    hatPreset?: HatPresetType;
    hatDecay?: number; // ハイハット長さ倍率 (0.4 ~ 1.8)
  };
}

export interface VocalSlice {
  id: string;
  startSec: number;
  endSec: number;
  semitoneOffset: number;
  reverse: boolean;
  gain: number;
}

export interface VocalChopStep {
  beat: number;
  sliceId: string;
  semitoneOffset: number;
  velocity: number;
}

export interface VocalChopTrack {
  sourceFileId: string | null;
  volume: number;
  muted: boolean;
  solo: boolean;
  duckingAmount: number;
  reverbMix: number;
  highpassHz: number;
  slices: VocalSlice[];
  steps: VocalChopStep[];
}

export interface OneShotSample {
  id: string;
  fileId: string;
  name: string;
  color: string;
  gain: number; // サンプル共通音量 (0 ~ 1.5)
}

export interface OneShotEvent {
  id: string;
  sampleId: string;
  beat: number; // 1/4拍 (0.25) 単位で配置
  volume: number; // イベント個別音量 (0 ~ 1.5)
  semitoneOffset: number; // ピッチ (-12 ~ +12)
  reverse: boolean; // 逆再生
}

export interface OneShotTrack {
  volume: number;
  muted: boolean;
  solo: boolean;
  duckingAmount: number;
  samples: OneShotSample[];
  events: OneShotEvent[];
}

export interface MasterSettings {
  volume: number;
  clipperDrive: number; // 1.0 ~ 4.0
  limiterThresholdDb: number; // 例: -0.5 dB
}

export interface RemixProject {
  version: number;
  name: string;
  bpm: number; // デフォルト 200
  totalBars: number; // デフォルト 64 (256拍)
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  stemTracks: StemTrack[];
  kickTrack: KickTrack;
  builtinTrack: {
    volume: number;
    muted: boolean;
    duckingAmount: number;
    laneVolumes?: Partial<Record<BuiltinEventType, number>>;
    laneMuted?: Partial<Record<BuiltinEventType, boolean>>;
    events: BuiltinEvent[];
  };
  vocalChopTrack: VocalChopTrack;
  oneShotTrack?: OneShotTrack;
  master: MasterSettings;
}