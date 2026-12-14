export type StretchMode = 'repitch' | 'preserve-pitch';
export type FilterType = 'highpass' | 'lowpass';
export type HatPresetType = '909-open' | 'crisp-bright' | 'trashy-fc' | 'tight-closed';
export type NoiseMode = 'riser' | 'steady' | 'downlifter';

export type ChordQuality = 'maj' | 'min' | 'sus4' | 'sus2' | 'maj7' | 'min7' | '5';

/** 16分リズムグリッドの各ステップ状態: 0=休符, 1=発音(HIT), 2=伸ばし(TIE) */
export type ChordStepState = 0 | 1 | 2;
export type BassMode = 'reese' | 'sub' | 'offbeat';
export type BassDuckingMode = 'kick' | '4on4';
export type SnareMode = 'buildup' | 'backbeat' | 'offbeat' | 'quarter';
export type SnarePresetType = '909-snare' | 'tight-edm' | 'clap-snare' | 'hard-fc';
export type SidechainMode = 'kick' | '4on4';
export type SidechainCurve = 'linear' | 'smooth' | 'punch';

export interface BassSynthParams {
  presetId: string;
  mode: BassMode;
  // オシレーター & モノ互換低域レイヤー
  unisonVoices: 1 | 2 | 4;
  detuneCents: number; // 0 ~ 50 (Reese のうねり量)
  stereoWidth: number; // 0 ~ 0.8 (中低域のみ展開、超低域は常にモノ)
  subSineMix: number; // 0 ~ 1 (位相安定用の純サイン波Sub)
  // フィルター & うねりLFO
  cutoffHz: number; // 80 ~ 4000
  resonance: number; // 0.5 ~ 12
  filterEnvAmount: number; // 0 ~ 4500 (Offbeatのパンチ感)
  filterEnvDecayMs: number; // 20 ~ 600
  lfoRateHz: number; // 0.1 ~ 6.0 (Reeseの揺れ速度)
  lfoDepthHz: number; // 0 ~ 1400
  // エンベロープ & グライド
  attackMs: number; // 1 ~ 120
  decayMs: number; // 30 ~ 800
  sustain: number; // 0 ~ 1
  releaseMs: number; // 15 ~ 500
  glideMs: number; // 0 ~ 250 (ポルタメント)
  // 倍音サチュレーション
  driveAmount: number; // 0 ~ 1 (小型スピーカーでも聴こえる倍音付加)
}

export interface BassNote {
  id: string;
  midi: number; // 24 (C1) ~ 60 (C4)
  startBeat: number;
  durationBeats: number;
  velocity: number; // 0.1 ~ 1.0
  slide?: boolean;
}

export interface BassTrack {
  volume: number; // 0 ~ 1.5
  muted: boolean;
  solo: boolean;
  duckingAmount: number; // 0 ~ 1
  duckingMode: BassDuckingMode; // 'kick' = キック時のみ / '4on4' = 毎拍ダッキング
  params: BassSynthParams;
  notes: BassNote[];
}

export interface CustomChordStep {
  /** キーのルートからの半音オフセット (0 ~ 11) */
  rootOffset: number;
  quality: ChordQuality;
  /** オクターブ調整 (-1 | 0 | 1) */
  octaveShift?: number;
}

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
  duckingMode?: SidechainMode;
  duckingCurve?: SidechainCurve;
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
    keyRoot?: number; // 0(C) ~ 11(B)
    scale?: 'minor' | 'major';
    progressionId?: string;
    maxDivision?: 8 | 16 | 32;
    pitchRiseSemitones?: number;
    hatPreset?: HatPresetType;
    hatDecay?: number; // ハイハット長さ倍率 (0.4 ~ 1.8)
    // --- Step C: Supersaw Chords 強化パラメータ ---
    chordVoices?: number; // レイヤー数 (1 ~ 7)
    chordDetune?: number; // デチューン幅 cents (0 ~ 45)
    chordAttackMs?: number; // 立ち上がり (2 ~ 300 ms)
    chordReleaseMs?: number; // 余韻 (15 ~ 600 ms)
    chordCutoffHz?: number; // 明るさ LPF (800 ~ 16000 Hz)
    chordBeatsPerStep?: 2 | 4 | 8; // 1コードあたりの拍数
    chordPattern?: ChordStepState[]; // 16分音符×16ステップ (1小節ループ)
    customChords?: CustomChordStep[]; // カスタムコード進行 (最大8コード)
    snareMode?: SnareMode;
    snarePreset?: SnarePresetType;
    snareDecay?: number; // スネア余韻倍率 (0.4 ~ 1.8)
    snarePitchSemitones?: number; // 定常モード時の固定ピッチ (-12 ~ +12)
    noiseMode?: NoiseMode;
    noiseHighpassHz?: number;
    noiseLowpassHz?: number;
    noiseStereoWidth?: number;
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
  duckingMode?: SidechainMode;
  duckingReleaseRatio?: number;
  duckingCurve?: SidechainCurve;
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
  duckingMode?: SidechainMode;
  duckingReleaseRatio?: number;
  duckingCurve?: SidechainCurve;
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
  sectionMarkers?: SectionMarker[]; // ← 追加
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  stemTracks: StemTrack[];
  kickTrack: KickTrack;
  builtinTrack: {
    volume: number;
    muted: boolean;
    duckingAmount: number;
    duckingMode?: SidechainMode;
    duckingReleaseRatio?: number;
    duckingCurve?: SidechainCurve;
    laneDucking?: Partial<Record<BuiltinEventType, number>>;
    laneVolumes?: Partial<Record<BuiltinEventType, number>>;
    laneMuted?: Partial<Record<BuiltinEventType, boolean>>;
    events: BuiltinEvent[];
  };
  vocalChopTrack: VocalChopTrack;
  oneShotTrack?: OneShotTrack;
  leadTrack?: LeadTrack;
  master: MasterSettings;
  trackMix?: Record<string, TrackMixSettings>;
  bassTrack?: BassTrack;
}
// --- Lead Synth 型定義（ファイル内の適当な場所に追加） ---
export type LeadWaveform = 'sawtooth' | 'square' | 'triangle';
export type LeadDriveMode = 'soft' | 'hard' | 'scream' | 'fold';
export type LeadDelayDivision = '1/8' | '3/16' | '1/4';

export interface LeadNote {
  id: string;
  midi: number; // 36 (C2) ~ 96 (C7)
  startBeat: number;
  durationBeats: number;
  velocity: number; // 0.1 ~ 1.0
  slide?: boolean; // 前の音から滑らかにスライド / しゃくり上げ
}

export interface LeadSynthParams {
  presetId: string;
  // Oscillator
  waveform: LeadWaveform;
  unisonVoices: 1 | 3 | 5 | 7;
  detuneCents: number; // 0 ~ 55
  stereoWidth: number; // 0 ~ 1
  subOctaveMix: number; // 0 ~ 1 (-1oct)
  highOctaveMix: number; // 0 ~ 1 (+1oct)
  noiseMix: number; // 0 ~ 0.6 (エアノイズ)
  // Filter & Filter Env
  filterType: 'lowpass' | 'bandpass';
  cutoffHz: number; // 250 ~ 18000
  resonance: number; // 0.5 ~ 16
  filterEnvAmount: number; // -6000 ~ +12000 Hz
  filterEnvDecayMs: number; // 15 ~ 800 ms
  // Amp ADSR
  attackMs: number; // 1 ~ 250 ms
  decayMs: number; // 20 ~ 1000 ms
  sustain: number; // 0 ~ 1
  releaseMs: number; // 15 ~ 700 ms
  // Expression
  monophonic: boolean;
  glideMs: number; // 0 ~ 250 ms
  pitchEnvSemitones: number; // -12 ~ +12
  pitchEnvDecayMs: number; // 5 ~ 150 ms
  vibratoDepthCents: number; // 0 ~ 80
  vibratoRateHz: number; // 2 ~ 10
  vibratoDelayMs: number; // 0 ~ 400
  // Drive & Tone
  driveMode: LeadDriveMode;
  driveAmount: number; // 0 ~ 1
  toneEqDb: number; // -6 ~ +10 dB (3.2kHz プレゼンス)
  // Space FX
  delayMix: number; // 0 ~ 0.7
  delayDivision: LeadDelayDivision;
  delayFeedback: number; // 0 ~ 0.75
  reverbMix: number; // 0 ~ 0.8
  reverbDecaySec: number; // 0.6 ~ 4.0
  reverbDucking: number; // 0 ~ 0.95 (鳴っている間リバーブをダッキング)
}

export interface LeadPitchBendPoint {
  beat: number;
  semitones: number; // -12 ~ +12
}

export interface LeadFilterPoint {
  beat: number;
  cutoffHz: number; // 200 ~ 18000
}
export interface SectionMarker {
  id: string;
  bar: number; // 0始まりの小節番号（0 = 1小節目）
  label: string; // 例: "Intro", "Break", "Build", "Drop 1"
  color: string;
}
export interface LeadTrack {
  volume: number; // 0 ~ 1.5
  muted: boolean;
  solo: boolean;
  duckingAmount: number; // キック連動サイドチェイン (0 ~ 1)
  duckingMode?: SidechainMode;
  duckingReleaseRatio?: number;
  duckingCurve?: SidechainCurve;
  keyRoot: number; // 0(C) ~ 11(B)（ガイド表示用）
  scale: 'minor' | 'major';
  params: LeadSynthParams;
  notes: LeadNote[];
  // --- Phase 2 追加 ---
  pitchBendAutomation?: LeadPitchBendPoint[];
  filterAutomationEnabled?: boolean;
  filterAutomation?: LeadFilterPoint[];
}

export interface TrackMixSettings {
  /** 20以下は完全バイパス（OFF）、21〜500Hzでハイパス有効 */
  lowCutHz: number;
  /** Low Shelf (120Hz): -12 〜 +12 dB */
  lowGainDb: number;
  /** High Shelf (8kHz): -12 〜 +12 dB */
  highGainDb: number;
  /** Stereo Pan: -1.0 (L) 〜 0.0 (C) 〜 +1.0 (R) */
  pan: number;
  /** true のとき EQ のみバイパス（Panは維持） */
  eqBypass: boolean;
}

export const DEFAULT_TRACK_MIX: TrackMixSettings = {
  lowCutHz: 20,
  lowGainDb: 0,
  highGainDb: 0,
  pan: 0,
  eqBypass: false,
};

export function resolveTrackMix(
  partial?: Partial<TrackMixSettings>
): TrackMixSettings {
  return {
    lowCutHz: Math.max(20, Math.min(500, partial?.lowCutHz ?? DEFAULT_TRACK_MIX.lowCutHz)),
    lowGainDb: Math.max(-12, Math.min(12, partial?.lowGainDb ?? DEFAULT_TRACK_MIX.lowGainDb)),
    highGainDb: Math.max(-12, Math.min(12, partial?.highGainDb ?? DEFAULT_TRACK_MIX.highGainDb)),
    pan: Math.max(-1, Math.min(1, partial?.pan ?? DEFAULT_TRACK_MIX.pan)),
    eqBypass: Boolean(partial?.eqBypass ?? DEFAULT_TRACK_MIX.eqBypass),
  };
}