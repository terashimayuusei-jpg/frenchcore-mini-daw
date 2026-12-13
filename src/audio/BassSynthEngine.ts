import { resolveChordConfig } from './SynthPresets';
import type {
  BassNote,
  BassSynthParams,
  BassTrack,
  BuiltinEvent,
  KickStep,
} from '../types/project';
import type { ScheduleOptions } from './RenderGraph';

export interface BassPresetDef {
  id: string;
  name: string;
  color: string;
  params: BassSynthParams;
}

export const BASS_PRESETS: readonly BassPresetDef[] = [
  {
    id: 'reese-dark',
    name: 'Dark Reese (Break)',
    color: '#10b981',
    params: {
      presetId: 'reese-dark',
      mode: 'reese',
      unisonVoices: 4,
      detuneCents: 26,
      stereoWidth: 0.45,
      subSineMix: 0.7,
      cutoffHz: 420,
      resonance: 1.8,
      filterEnvAmount: 180,
      filterEnvDecayMs: 280,
      lfoRateHz: 0.65,
      lfoDepthHz: 260,
      attackMs: 28,
      decayMs: 320,
      sustain: 0.92,
      releaseMs: 180,
      glideMs: 85,
      driveAmount: 0.42,
    },
  },
  {
    id: 'reese-neuro',
    name: 'Neuro Growl Reese',
    color: '#14b8a6',
    params: {
      presetId: 'reese-neuro',
      mode: 'reese',
      unisonVoices: 4,
      detuneCents: 38,
      stereoWidth: 0.6,
      subSineMix: 0.6,
      cutoffHz: 680,
      resonance: 4.5,
      filterEnvAmount: 650,
      filterEnvDecayMs: 220,
      lfoRateHz: 1.8,
      lfoDepthHz: 520,
      attackMs: 12,
      decayMs: 260,
      sustain: 0.9,
      releaseMs: 120,
      glideMs: 65,
      driveAmount: 0.72,
    },
  },
  {
    id: 'sub-pure',
    name: 'Pure Sub (Mono)',
    color: '#3b82f6',
    params: {
      presetId: 'sub-pure',
      mode: 'sub',
      unisonVoices: 1,
      detuneCents: 0,
      stereoWidth: 0,
      subSineMix: 1.0,
      cutoffHz: 240,
      resonance: 0.7,
      filterEnvAmount: 0,
      filterEnvDecayMs: 120,
      lfoRateHz: 0.5,
      lfoDepthHz: 0,
      attackMs: 8,
      decayMs: 200,
      sustain: 0.96,
      releaseMs: 110,
      glideMs: 55,
      driveAmount: 0.14,
    },
  },
  {
    id: 'sub-warm',
    name: 'Warm Driven Sub',
    color: '#6366f1',
    params: {
      presetId: 'sub-warm',
      mode: 'sub',
      unisonVoices: 1,
      detuneCents: 0,
      stereoWidth: 0,
      subSineMix: 0.85,
      cutoffHz: 360,
      resonance: 1.2,
      filterEnvAmount: 140,
      filterEnvDecayMs: 140,
      lfoRateHz: 0.5,
      lfoDepthHz: 0,
      attackMs: 5,
      decayMs: 220,
      sustain: 0.95,
      releaseMs: 95,
      glideMs: 42,
      driveAmount: 0.48,
    },
  },
  {
    id: 'offbeat-euphoric',
    name: 'Euphoric Offbeat',
    color: '#f59e0b',
    params: {
      presetId: 'offbeat-euphoric',
      mode: 'offbeat',
      unisonVoices: 2,
      detuneCents: 14,
      stereoWidth: 0.35,
      subSineMix: 0.75,
      cutoffHz: 340,
      resonance: 2.8,
      filterEnvAmount: 2400,
      filterEnvDecayMs: 115,
      lfoRateHz: 0.5,
      lfoDepthHz: 0,
      attackMs: 2,
      decayMs: 160,
      sustain: 0.52,
      releaseMs: 55,
      glideMs: 18,
      driveAmount: 0.36,
    },
  },
  {
    id: 'offbeat-acid',
    name: 'Punchy Rolling Bass',
    color: '#ec4899',
    params: {
      presetId: 'offbeat-acid',
      mode: 'offbeat',
      unisonVoices: 2,
      detuneCents: 18,
      stereoWidth: 0.25,
      subSineMix: 0.65,
      cutoffHz: 280,
      resonance: 6.2,
      filterEnvAmount: 3100,
      filterEnvDecayMs: 90,
      lfoRateHz: 0.5,
      lfoDepthHz: 0,
      attackMs: 1,
      decayMs: 130,
      sustain: 0.35,
      releaseMs: 40,
      glideMs: 24,
      driveAmount: 0.58,
    },
  },
];

export function createDefaultBassParams(): BassSynthParams {
  return { ...BASS_PRESETS[0].params };
}

export function createDefaultBassTrack(): BassTrack {
  return {
    volume: 0.85,
    muted: false,
    solo: false,
    duckingAmount: 0.85,
    duckingMode: 'kick',
    params: createDefaultBassParams(),
    notes: [],
  };
}

export function resolveBassTrack(raw?: Partial<BassTrack>): BassTrack {
  const def = createDefaultBassTrack();
  if (!raw) return def;
  return {
    volume: typeof raw.volume === 'number' ? raw.volume : def.volume,
    muted: Boolean(raw.muted),
    solo: Boolean(raw.solo),
    duckingAmount:
      typeof raw.duckingAmount === 'number' ? raw.duckingAmount : def.duckingAmount,
    duckingMode: raw.duckingMode === '4on4' ? '4on4' : 'kick',
    params: {
      ...def.params,
      ...(raw.params ?? {}),
    },
    notes: Array.isArray(raw.notes) ? raw.notes : [],
  };
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clampFreq(hz: number): number {
  return Math.max(24, Math.min(18000, hz));
}

function createBassDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const amt = Math.max(0, Math.min(1, amount));
  if (amt <= 0.01) {
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / samples - 1;
    }
    return curve;
  }
  // 2次・3次倍音を自然に足す非対称ウォームサチュレーション
  const k = 1 + amt * 7.5;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    const asym = x + amt * 0.08 * x * x;
    curve[i] = Math.max(-1, Math.min(1, Math.tanh(asym * k) / norm));
  }
  return curve;
}

/** 単一ベースボイスのスケジューリング（モノラルSub＋中低域Saw分離で位相安全） */
function scheduleBassVoice(
  ctx: BaseAudioContext,
  note: BassNote,
  prevNote: BassNote | null,
  params: BassSynthParams,
  destination: AudioNode,
  when: number,
  holdDurSec: number,
  stopLimitSec: number,
  sources: AudioScheduledSourceNode[]
): void {
  const targetFreq = midiToFreq(note.midi);
  const attackSec = Math.max(0.001, params.attackMs / 1000);
  const decaySec = Math.max(0.02, params.decayMs / 1000);
  const releaseSec = Math.max(0.012, params.releaseMs / 1000);
  const sustain = Math.max(0.001, Math.min(1, params.sustain));
  const velocity = Math.max(0.1, Math.min(1.0, note.velocity));

  const noteOffTime = when + Math.max(0.015, holdDurSec);
  const envEndTime = Math.min(stopLimitSec, noteOffTime + releaseSec);
  if (envEndTime <= when + 0.005) return;

  // 1. ポルタメント / グライド計算
  const shouldGlide =
    (params.glideMs > 1 && prevNote !== null && prevNote.midi !== note.midi) ||
    Boolean(note.slide);
  let startFreq = targetFreq;
  let glideSec = 0;

  if (shouldGlide) {
    if (prevNote && prevNote.midi !== note.midi) {
      startFreq = midiToFreq(prevNote.midi);
      glideSec = Math.min(
        holdDurSec * 0.85,
        Math.max(
          0.015,
          (note.slide ? Math.max(params.glideMs, 95) : params.glideMs) / 1000
        )
      );
    } else if (note.slide) {
      startFreq = midiToFreq(note.midi - 2);
      glideSec = Math.min(holdDurSec * 0.6, Math.max(0.04, params.glideMs / 1000));
    }
  }

  const applyGlide = (osc: OscillatorNode, freqMul = 1) => {
    const fTarget = clampFreq(targetFreq * freqMul);
    if (glideSec > 0.004) {
      osc.frequency.setValueAtTime(clampFreq(startFreq * freqMul), when);
      osc.frequency.exponentialRampToValueAtTime(fTarget, when + glideSec);
    } else {
      osc.frequency.setValueAtTime(fTarget, when);
    }
  };

  // 2. Amp Envelope (ADSR)
  const ampGain = ctx.createGain();
  const level = velocity * 0.52;
  const atkEnd = Math.min(noteOffTime, when + attackSec);
  const decEnd = Math.min(noteOffTime, atkEnd + decaySec);
  const sustainLevel = Math.max(0.0002, level * sustain);

  ampGain.gain.setValueAtTime(0.0001, when);
  ampGain.gain.linearRampToValueAtTime(level, atkEnd);
  if (decEnd > atkEnd + 0.001) {
    ampGain.gain.exponentialRampToValueAtTime(sustainLevel, decEnd);
  }
  if (noteOffTime > decEnd + 0.001) {
    ampGain.gain.setValueAtTime(sustainLevel, noteOffTime);
  }
  ampGain.gain.exponentialRampToValueAtTime(
    0.0001,
    Math.max(noteOffTime + 0.005, envEndTime)
  );
  ampGain.connect(destination);

  // 3. クリーン・モノラル Sub Sine レイヤー（位相キャンセル防止の土台）
  if (params.subSineMix > 0.02) {
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    applyGlide(subOsc, 1.0);

    const subGain = ctx.createGain();
    subGain.gain.value = params.subSineMix * 0.85;
    subOsc.connect(subGain);
    subGain.connect(ampGain);

    subOsc.start(when);
    subOsc.stop(envEndTime + 0.015);
    sources.push(subOsc);

    // Pure Sub モード時は薄い Triangle で倍音補強
    if (params.mode === 'sub') {
      const triOsc = ctx.createOscillator();
      triOsc.type = 'triangle';
      applyGlide(triOsc, 1.0);

      const triFilter = ctx.createBiquadFilter();
      triFilter.type = 'lowpass';
      triFilter.frequency.value = clampFreq(params.cutoffHz);
      triFilter.Q.value = Math.max(0.5, params.resonance);

      const triGain = ctx.createGain();
      triGain.gain.value = 0.28;

      triOsc.connect(triFilter);
      triFilter.connect(triGain);
      triGain.connect(ampGain);

      triOsc.start(when);
      triOsc.stop(envEndTime + 0.015);
      sources.push(triOsc);
    }
  }

  // 4. Reese / Offbeat 用 上層ボディ（Saw / Square + LPF + Env + LFO）
  if (params.mode === 'reese' || params.mode === 'offbeat') {
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.Q.value = Math.max(0.5, Math.min(14, params.resonance));

    const baseCut = clampFreq(params.cutoffHz);
    const peakCut = clampFreq(baseCut + params.filterEnvAmount);
    const fDecaySec = Math.max(0.02, params.filterEnvDecayMs / 1000);

    bodyFilter.frequency.setValueAtTime(peakCut, when);
    if (Math.abs(peakCut - baseCut) > 4) {
      bodyFilter.frequency.exponentialRampToValueAtTime(
        baseCut,
        Math.min(envEndTime, when + fDecaySec)
      );
    }

    // Reese のうねり LFO
    if (params.lfoDepthHz > 5 && params.lfoRateHz > 0.05) {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = Math.max(0.1, Math.min(8, params.lfoRateHz));
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = Math.min(params.lfoDepthHz, baseCut * 0.85);
      lfo.connect(lfoGain);
      lfoGain.connect(bodyFilter.frequency);
      lfo.start(when);
      lfo.stop(envEndTime + 0.02);
      sources.push(lfo);
    }

    // Sub Sine と超低域が干渉しないよう、ステレオ展開時はボディ側を軽く95Hzハイパス
    let bodyOut: AudioNode = bodyFilter;
    if (params.subSineMix > 0.25 && params.stereoWidth > 0.05) {
      const cleanHpf = ctx.createBiquadFilter();
      cleanHpf.type = 'highpass';
      cleanHpf.frequency.value = 95;
      bodyFilter.connect(cleanHpf);
      bodyOut = cleanHpf;
    }

    const bodyGain = ctx.createGain();
    const voices = params.unisonVoices;
    bodyGain.gain.value =
      (params.mode === 'offbeat' ? 0.65 : 0.72) / Math.sqrt(Math.max(1, voices));
    bodyOut.connect(bodyGain);
    bodyGain.connect(ampGain);

    for (let v = 0; v < voices; v++) {
      const norm = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.detune.value = norm * params.detuneCents;
      applyGlide(osc, 1.0);

      if (
        voices > 1 &&
        params.stereoWidth > 0.02 &&
        typeof ctx.createStereoPanner === 'function'
      ) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = Math.max(-0.85, Math.min(0.85, norm * params.stereoWidth));
        osc.connect(pan);
        pan.connect(bodyFilter);
      } else {
        osc.connect(bodyFilter);
      }

      osc.start(when);
      osc.stop(envEndTime + 0.015);
      sources.push(osc);
    }

    // Offbeat モード時はオクターブ上の薄い Saw で抜け感を足す
    if (params.mode === 'offbeat') {
      const topOsc = ctx.createOscillator();
      topOsc.type = 'square';
      applyGlide(topOsc, 2.0);
      const topGain = ctx.createGain();
      topGain.gain.value = 0.22;
      topOsc.connect(topGain);
      topGain.connect(bodyFilter);
      topOsc.start(when);
      topOsc.stop(envEndTime + 0.015);
      sources.push(topOsc);
    }
  }
}

/**
 * ベースシンセ全体のスケジューリング（キック連動 / 4つ打ちサイドチェイン対応）
 */
export function scheduleBassTrack(
  ctx: BaseAudioContext,
  track: BassTrack,
  destination: AudioNode,
  bpm: number,
  options: ScheduleOptions,
  sources: AudioScheduledSourceNode[],
  kickSteps: KickStep[] = []
): void {
  const { startBeat, endBeat, baseTime } = options;
  if (track.notes.length === 0) return;

  const params = track.params;
  const secPerBeat = 60 / bpm;
  const rangeEndTime = baseTime + (endBeat - startBeat) * secPerBeat;
  const releaseSec = Math.max(0.015, params.releaseMs / 1000);

  const sortedNotes = [...track.notes].sort((a, b) =>
    a.startBeat !== b.startBeat ? a.startBeat - b.startBeat : a.midi - b.midi
  );

  // トラック共通バス: VoiceBus -> DCカットHPF(26Hz) -> Warm Drive -> Sidechain Ducking -> destination
  const voiceBus = ctx.createGain();
  voiceBus.gain.value = 1.0;

  const subSafeHpf = ctx.createBiquadFilter();
  subSafeHpf.type = 'highpass';
  subSafeHpf.frequency.value = 26;
  subSafeHpf.Q.value = 0.707;

  const shaper = ctx.createWaveShaper();
  shaper.curve = createBassDriveCurve(params.driveAmount);
  shaper.oversample = params.driveAmount > 0.1 ? '2x' : 'none';

  const driveComp = ctx.createGain();
  driveComp.gain.value = 1 / (1 + params.driveAmount * 0.28);

  const duckGain = ctx.createGain();
  duckGain.gain.setValueAtTime(1.0, baseTime);

  voiceBus.connect(subSafeHpf);
  subSafeHpf.connect(shaper);
  shaper.connect(driveComp);
  driveComp.connect(duckGain);
  duckGain.connect(destination);

  // サイドチェインダッキングの適用
  if (track.duckingAmount > 0.01) {
    const triggerBeats: number[] = [];
    if (track.duckingMode === '4on4') {
      const firstBeat = Math.floor(startBeat);
      for (let b = firstBeat; b < endBeat; b += 1) {
        if (b >= startBeat - 0.5) triggerBeats.push(b);
      }
    } else {
      for (const ks of kickSteps) {
        if (ks.beat >= startBeat - 0.5 && ks.beat < endBeat) {
          triggerBeats.push(ks.beat);
        }
      }
    }

    const duckFloor = Math.max(0.02, 1.0 - track.duckingAmount);
    const duckRelSec = Math.min(secPerBeat * 0.58, 0.22);

    for (const trigBeat of triggerBeats) {
      const tHit = baseTime + (trigBeat - startBeat) * secPerBeat;
      const tEnd = Math.min(rangeEndTime, tHit + duckRelSec);
      if (tEnd <= baseTime) continue;

      if (tHit >= baseTime) {
        duckGain.gain.setValueAtTime(1.0, Math.max(baseTime, tHit - 0.004));
        duckGain.gain.linearRampToValueAtTime(duckFloor, tHit + 0.003);
        duckGain.gain.exponentialRampToValueAtTime(
          1.0,
          Math.max(tHit + 0.015, tEnd)
        );
      } else {
        // 再生開始位置がダッキング途中だった場合の補間
        const progress = Math.max(0, Math.min(1, (baseTime - tHit) / duckRelSec));
        const currVal = duckFloor + (1.0 - duckFloor) * progress;
        duckGain.gain.setValueAtTime(currVal, baseTime);
        duckGain.gain.exponentialRampToValueAtTime(1.0, Math.max(baseTime + 0.01, tEnd));
      }
    }
  }

  // モノフォニック・ノートのスケジューリング
  for (let i = 0; i < sortedNotes.length; i++) {
    const note = sortedNotes[i];
    const nextNote = sortedNotes[i + 1] ?? null;
    const prevNote = i > 0 ? sortedNotes[i - 1] : null;

    if (note.startBeat >= endBeat) break;
    const noteEndBeat = note.startBeat + note.durationBeats;
    if (noteEndBeat + releaseSec / secPerBeat <= startBeat) continue;

    const rawWhen = baseTime + (note.startBeat - startBeat) * secPerBeat;
    const rawEnd = baseTime + (noteEndBeat - startBeat) * secPerBeat;
    if (rawEnd <= baseTime + 0.005) continue;

    const when = Math.max(baseTime, rawWhen);
    let effectiveEnd = Math.min(rangeEndTime, rawEnd);

    // モノフォニック固定：次のノートが始まったら前のノートを切る
    if (nextNote && nextNote.startBeat > note.startBeat + 0.001) {
      const nextStartTime = baseTime + (nextNote.startBeat - startBeat) * secPerBeat;
      if (effectiveEnd > nextStartTime) {
        effectiveEnd = Math.max(when + 0.015, nextStartTime);
      }
    }

    const holdDurSec = Math.max(0.015, effectiveEnd - when);
    const stopLimit =
      nextNote && nextNote.startBeat > note.startBeat + 0.001
        ? Math.min(
            rangeEndTime,
            Math.max(
              effectiveEnd + 0.02,
              baseTime + (nextNote.startBeat - startBeat) * secPerBeat + 0.025
            )
          )
        : rangeEndTime;

    const glidePrev =
      prevNote && note.startBeat - (prevNote.startBeat + prevNote.durationBeats) <= 0.5
        ? prevNote
        : null;

    scheduleBassVoice(
      ctx,
      note,
      glidePrev,
      params,
      voiceBus,
      when,
      holdDurSec,
      stopLimit,
      sources
    );
  }
}

/** 鍵盤クリック・プリセット切替時の単音試聴 */
export function previewBassNote(
  ctx: AudioContext,
  midi: number,
  params: BassSynthParams,
  volume = 0.85,
  holdSec = 0.32
): void {
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  const now = ctx.currentTime + 0.006;
  const relSec = Math.max(0.03, Math.min(0.4, params.releaseMs / 1000));
  const stopLimit = now + holdSec + relSec + 0.05;

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 26;

  const shaper = ctx.createWaveShaper();
  shaper.curve = createBassDriveCurve(params.driveAmount);

  const outGain = ctx.createGain();
  outGain.gain.value = Math.max(0.05, Math.min(1.5, volume));

  hpf.connect(shaper);
  shaper.connect(outGain);
  outGain.connect(ctx.destination);

  const dummy: AudioScheduledSourceNode[] = [];
  scheduleBassVoice(
    ctx,
    { id: 'preview', midi, startBeat: 0, durationBeats: 1, velocity: 0.92 },
    null,
    { ...params, glideMs: 0 },
    hpf,
    now,
    holdSec,
    stopLimit,
    dummy
  );
}

/**
 * Supersaw Chords のコード進行（ルート音）からベースラインを1クリック生成
 */
export function generateBassFromChords(options: {
  builtinEvents: BuiltinEvent[];
  startBeat: number;
  endBeat: number;
  style: 'sustain' | 'offbeat' | 'rolling-8th';
  fallbackKeyRoot: number;
}): BassNote[] {
  const { builtinEvents, startBeat, endBeat, style, fallbackKeyRoot } = options;

  // 低音域の美味しい帯域（E1=28 〜 D#2=39 あたり）に自動マッピング
  const pcToBassMidi = (pc: number): number => {
    const base = 24 + (((pc % 12) + 12) % 12); // C1(24) ~ B1(35)
    return base < 28 ? base + 12 : base; // E1未満は1オクターブ上げて音程を明瞭に
  };

  const spans: Array<{ startBeat: number; endBeat: number; midi: number }> = [];
  for (const ev of builtinEvents) {
    if (ev.type !== 'supersaw-chords') continue;
    if (ev.startBeat >= endBeat || ev.startBeat + ev.durationBeats <= startBeat) {
      continue;
    }
    const cfg = resolveChordConfig(ev.params);
    if (cfg.chords.length === 0) continue;
    const blocks = Math.ceil(ev.durationBeats / cfg.beatsPerStep);

    for (let b = 0; b < blocks; b++) {
      const s = Math.max(startBeat, ev.startBeat + b * cfg.beatsPerStep);
      const e = Math.min(
        endBeat,
        ev.startBeat + ev.durationBeats,
        ev.startBeat + (b + 1) * cfg.beatsPerStep
      );
      if (e <= s + 0.01) continue;
      const chord = cfg.chords[b % cfg.chords.length];
      const rootPc = (cfg.keyRoot + chord.rootOffset) % 12;
      spans.push({ startBeat: s, endBeat: e, midi: pcToBassMidi(rootPc) });
    }
  }

  if (spans.length === 0) {
    spans.push({
      startBeat,
      endBeat,
      midi: pcToBassMidi(fallbackKeyRoot),
    });
  }

  const notes: BassNote[] = [];
  for (const span of spans) {
    if (style === 'sustain') {
      notes.push({
        id: crypto.randomUUID(),
        midi: span.midi,
        startBeat: Math.round(span.startBeat * 1000) / 1000,
        durationBeats: Math.round((span.endBeat - span.startBeat) * 1000) / 1000,
        velocity: 0.92,
      });
    } else if (style === 'offbeat') {
      // 各拍の裏（+0.5拍目）に配置
      const firstBeat = Math.floor(span.startBeat);
      for (let b = firstBeat; b < span.endBeat; b += 1) {
        const off = b + 0.5;
        if (off < span.startBeat - 0.01 || off >= span.endBeat - 0.01) continue;
        notes.push({
          id: crypto.randomUUID(),
          midi: span.midi,
          startBeat: off,
          durationBeats: Math.min(0.45, span.endBeat - off),
          velocity: 0.94,
        });
      }
    } else {
      // 8分音符（0.5拍）で刻むローリングベース
      const step = 0.5;
      for (let b = span.startBeat; b < span.endBeat - 0.01; b += step) {
        const isDownbeat = Math.abs(b - Math.round(b)) < 0.05;
        notes.push({
          id: crypto.randomUUID(),
          midi: span.midi,
          startBeat: Math.round(b * 1000) / 1000,
          durationBeats: Math.min(0.42, span.endBeat - b),
          velocity: isDownbeat ? 0.72 : 0.95,
        });
      }
    }
  }

  return notes;
}