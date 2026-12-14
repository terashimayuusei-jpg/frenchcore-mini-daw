import { useProjectStore } from '../store/useProjectStore';
import type {
  BassNote,
  BuiltinEvent,
  BuiltinEventType,
  KickStep,
  LeadNote,
  SidechainCurve,
  SidechainMode,
} from '../types/project';

/** Gemini REST API (functionDeclarations) 用のツール定義 */
export const DAW_FUNCTION_DECLARATIONS = [
  {
    name: 'set_project_settings',
    description: 'BPM、総小節数、またはループ範囲を変更する。',
    parameters: {
      type: 'OBJECT',
      properties: {
        bpm: { type: 'NUMBER', description: 'テンポ (60〜300)。例: 200' },
        totalBars: { type: 'INTEGER', description: '総小節数 (8〜256)' },
        loopEnabled: { type: 'BOOLEAN', description: 'ループ再生のON/OFF' },
        loopStartBar: { type: 'INTEGER', description: 'ループ開始小節 (1始まり)' },
        loopEndBar: { type: 'INTEGER', description: 'ループ終了小節 (1始まり・この小節の終わりまで)' },
      },
    },
  },
  {
    name: 'add_section_marker',
    description: 'タイムライン上にセクションマーカー（Intro, Break, Buildup, Drop 等）を追加する。',
    parameters: {
      type: 'OBJECT',
      properties: {
        bar: { type: 'INTEGER', description: '開始小節番号 (1始まり。1小節目=1, 17小節目=17)' },
        label: { type: 'STRING', description: 'セクション名 (例: Intro, Buildup, Drop 1)' },
        color: { type: 'STRING', description: 'HEXカラーコード (例: #f59e0b, #ec4899, #38bdf8)' },
      },
      required: ['bar', 'label'],
    },
  },
  {
    name: 'set_kick_pattern',
    description:
      '指定した小節範囲にキックステップを配置する（範囲内の既存キックは上書きされる）。1小節=4拍。',
    parameters: {
      type: 'OBJECT',
      properties: {
        startBar: { type: 'INTEGER', description: '開始小節 (1始まり)' },
        lengthBars: { type: 'NUMBER', description: '配置する長さ（小節数。例: 4）' },
        steps: {
          type: 'ARRAY',
          description: 'startBar先頭からの相対位置で指定するキックの配列',
          items: {
            type: 'OBJECT',
            properties: {
              beatOffset: {
                type: 'NUMBER',
                description: 'startBar先頭からの相対拍 (0, 1, 2, 3, 4...。0.5や0.25も可)',
              },
              semitoneOffset: {
                type: 'INTEGER',
                description: '音程シフト (-12〜+12。通常は0)',
              },
              velocity: {
                type: 'NUMBER',
                description: '強さ (0.1〜1.0。通常は1.0)',
              },
              slotId: {
                type: 'STRING',
                description: 'キックスロット ("A" | "B" | "C" | "D")',
              },
            },
            required: ['beatOffset'],
          },
        },
      },
      required: ['startBar', 'lengthBars', 'steps'],
    },
  },
  {
    name: 'insert_kick_roll',
    description: 'ビルドアップ等に向けて、連打するキックロールを挿入する。',
    parameters: {
      type: 'OBJECT',
      properties: {
        startBar: { type: 'NUMBER', description: '開始小節 (1始まり。例: 7.5 = 7小節目の3拍目)' },
        durationBeats: { type: 'NUMBER', description: 'ロールの長さ（拍数。例: 4 = 1小節分）' },
        division: { type: 'INTEGER', description: '音符の細かさ (8, 16, 32 のいずれか)' },
        slotId: { type: 'STRING', description: 'キックスロット ("A" | "B" | "C" | "D")' },
        pitchRiseSemitones: { type: 'INTEGER', description: '終点に向けて上げる半音数 (0〜12)' },
        crescendo: { type: 'BOOLEAN', description: '徐々に大きくするか (true/false)' },
      },
      required: ['startBar', 'durationBeats', 'division'],
    },
  },
  {
    name: 'set_lead_notes',
    description:
      'Lead Synth トラックにメロディノートを打ち込む。MIDI番号は 36〜96（C4=60, F4=65, A4=69, C5=72）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        startBar: { type: 'INTEGER', description: '開始小節 (1始まり)' },
        lengthBars: { type: 'NUMBER', description: '対象範囲の長さ（小節数）' },
        replaceInRange: {
          type: 'BOOLEAN',
          description: 'trueの場合、対象範囲内の既存Leadノートを消してから配置する（推奨: true）',
        },
        notes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              beatOffset: { type: 'NUMBER', description: 'startBar先頭からの相対拍 (0始まり)' },
              durationBeats: { type: 'NUMBER', description: '音の長さ（拍数。0.25=16分, 0.5=8分, 1=4分）' },
              midi: { type: 'INTEGER', description: 'MIDIノート番号 (36〜96)' },
              velocity: { type: 'NUMBER', description: 'ベロシティ (0.1〜1.0)' },
            },
            required: ['beatOffset', 'durationBeats', 'midi'],
          },
        },
      },
      required: ['startBar', 'lengthBars', 'notes'],
    },
  },
  {
    name: 'set_bass_notes',
    description:
      'Bass Synth トラックにベースノートを打ち込む。MIDI番号は 24〜60（C2=36, F2=41, G2=43, A2=45, C3=48）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        startBar: { type: 'INTEGER', description: '開始小節 (1始まり)' },
        lengthBars: { type: 'NUMBER', description: '対象範囲の長さ（小節数）' },
        replaceInRange: {
          type: 'BOOLEAN',
          description: 'trueの場合、対象範囲内の既存Bassノートを消してから配置する（推奨: true）',
        },
        notes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              beatOffset: { type: 'NUMBER', description: 'startBar先頭からの相対拍 (0始まり)' },
              durationBeats: { type: 'NUMBER', description: '音の長さ（拍数）' },
              midi: { type: 'INTEGER', description: 'MIDIノート番号 (24〜60)' },
              velocity: { type: 'NUMBER', description: 'ベロシティ (0.1〜1.0)' },
            },
            required: ['beatOffset', 'durationBeats', 'midi'],
          },
        },
      },
      required: ['startBar', 'lengthBars', 'notes'],
    },
  },
  {
    name: 'add_builtin_fx',
    description:
      'Builtin Synth / FX トラックにライザー、インパクト、スネアビルドアップ、裏拍ハイハット、スーパーソーコード等を配置する。',
    parameters: {
      type: 'OBJECT',
      properties: {
        type: {
          type: 'STRING',
          description:
            '"riser-noise" | "impact" | "snare-buildup" | "offbeat-hat" | "supersaw-chords"',
        },
        startBar: { type: 'NUMBER', description: '開始小節 (1始まり)' },
        durationBars: { type: 'NUMBER', description: '長さ（小節数。例: 4, 8, 1）' },
        volume: { type: 'NUMBER', description: '音量 (0.1〜1.5。標準 1.0)' },
      },
      required: ['type', 'startBar', 'durationBars'],
    },
  },
  {
    name: 'set_sidechain',
    description: 'トラックまたはBuiltinレーンのサイドチェイン（ダッキング）を設定する。',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: {
          type: 'STRING',
          description:
            '"builtin" | "lead" | "bass" | "vocalChop" | "oneShot" | "riser-noise" | "impact" | "snare-buildup" | "offbeat-hat" | "supersaw-chords"',
        },
        amount: { type: 'NUMBER', description: 'ダッキング量 (0.0〜1.0)' },
        mode: { type: 'STRING', description: '"kick" (キック連動) または "4on4" (4つ打ち常時)' },
        curve: { type: 'STRING', description: '"linear" | "smooth" | "punch"' },
        releaseRatio: { type: 'NUMBER', description: '1拍に対する戻り長さ (0.15〜0.95)' },
      },
      required: ['target'],
    },
  },
];

const VALID_BUILTIN_TYPES: readonly BuiltinEventType[] = [
  'riser-noise',
  'impact',
  'snare-buildup',
  'offbeat-hat',
  'supersaw-chords',
];

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const toNumber = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** 現在のプロジェクト状況を軽量なテキスト要約にしてGeminiへ渡す */
export function buildProjectSummary(): string {
  const p = useProjectStore.getState().project;
  const markers = (p.sectionMarkers ?? [])
    .map((m) => `${m.bar + 1}小節目:${m.label}`)
    .join(', ');

  return JSON.stringify(
    {
      name: p.name,
      bpm: p.bpm,
      totalBars: p.totalBars,
      loop: {
        enabled: p.loopEnabled,
        startBar: Math.floor(p.loopStartBeat / 4) + 1,
        endBar: Math.ceil(p.loopEndBeat / 4),
      },
      sectionMarkers: markers || 'なし',
      counts: {
        kickSteps: p.kickTrack.steps.length,
        leadNotes: p.leadTrack?.notes.length ?? 0,
        bassNotes: p.bassTrack?.notes.length ?? 0,
        builtinEvents: p.builtinTrack.events.length,
      },
    },
    null,
    2
  );
}

/** Geminiから返ってきた1つの関数呼び出しをストアへ適用し、結果ログを返す */
export function executeDawToolCall(
  name: string,
  args: Record<string, unknown>
): string {
  const store = useProjectStore.getState();
  const maxBeats = store.project.totalBars * 4;

  switch (name) {
    case 'set_project_settings': {
      const logs: string[] = [];
      if (args.bpm !== undefined) {
        const bpm = clamp(Math.round(toNumber(args.bpm, store.project.bpm)), 60, 300);
        store.setBpm(bpm);
        logs.push(`BPM=${bpm}`);
      }
      if (args.totalBars !== undefined) {
        const bars = clamp(Math.round(toNumber(args.totalBars, store.project.totalBars)), 8, 256);
        store.setTotalBars(bars);
        logs.push(`総小節=${bars}`);
      }
      if (
        args.loopEnabled !== undefined ||
        args.loopStartBar !== undefined ||
        args.loopEndBar !== undefined
      ) {
        const enabled =
          args.loopEnabled !== undefined
            ? Boolean(args.loopEnabled)
            : store.project.loopEnabled;
        const startBeat =
          args.loopStartBar !== undefined
            ? Math.max(0, (toNumber(args.loopStartBar, 1) - 1) * 4)
            : store.project.loopStartBeat;
        const endBeat =
          args.loopEndBar !== undefined
            ? Math.max(startBeat + 4, toNumber(args.loopEndBar, 4) * 4)
            : store.project.loopEndBeat;
        store.setLoop(enabled, startBeat, endBeat);
        logs.push(`ループ=${enabled ? 'ON' : 'OFF'}`);
      }
      return `プロジェクト設定を更新: ${logs.join(', ') || '変更なし'}`;
    }

    case 'add_section_marker': {
      const bar1Based = Math.max(1, Math.round(toNumber(args.bar, 1)));
      const label = String(args.label ?? 'Section').slice(0, 24);
      const color = typeof args.color === 'string' && args.color.startsWith('#')
        ? args.color
        : '#38bdf8';
      store.addSectionMarker({
        id: crypto.randomUUID(),
        bar: bar1Based - 1,
        label,
        color,
      });
      return `マーカー追加: ${bar1Based}小節目「${label}」`;
    }

    case 'set_kick_pattern': {
      const startBar = Math.max(1, toNumber(args.startBar, 1));
      const lengthBars = Math.max(0.25, toNumber(args.lengthBars, 4));
      const targetStartBeat = clamp((startBar - 1) * 4, 0, maxBeats - 0.25);
      const patternBeats = Math.min(lengthBars * 4, maxBeats - targetStartBeat);
      const rawSteps = Array.isArray(args.steps) ? args.steps : [];

      const relativeSteps: KickStep[] = [];
      for (const item of rawSteps) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const beatOffset = toNumber(obj.beatOffset, -1);
        if (beatOffset < 0 || beatOffset >= patternBeats) continue;
        const slot = String(obj.slotId ?? 'A').toUpperCase();
        relativeSteps.push({
          beat: Math.round(beatOffset * 16) / 16,
          semitoneOffset: clamp(Math.round(toNumber(obj.semitoneOffset, 0)), -12, 12),
          velocity: clamp(toNumber(obj.velocity, 1.0), 0.1, 1.0),
          slotId: ['A', 'B', 'C', 'D'].includes(slot) ? slot : 'A',
        });
      }

      store.pasteKickPattern(targetStartBeat, patternBeats, relativeSteps);
      return `Kick: ${startBar}小節目から${lengthBars}小節に ${relativeSteps.length} ステップ配置`;
    }

    case 'insert_kick_roll': {
      const startBar = Math.max(1, toNumber(args.startBar, 1));
      const startBeat = clamp((startBar - 1) * 4, 0, maxBeats - 0.25);
      const durationBeats = clamp(toNumber(args.durationBeats, 4), 0.5, 32);
      const rawDiv = Math.round(toNumber(args.division, 16));
      const division: 8 | 16 | 32 = rawDiv >= 24 ? 32 : rawDiv >= 12 ? 16 : 8;
      const slot = String(args.slotId ?? 'A').toUpperCase();
      store.insertKickRoll({
        startBeat,
        durationBeats,
        division,
        slotId: ['A', 'B', 'C', 'D'].includes(slot) ? slot : 'A',
        pitchRiseSemitones: clamp(Math.round(toNumber(args.pitchRiseSemitones, 0)), 0, 12),
        crescendo: args.crescendo !== undefined ? Boolean(args.crescendo) : true,
      });
      return `Kickロール: ${startBar}小節目から ${durationBeats}拍分 (${division}分音符)`;
    }

    case 'set_lead_notes': {
      const startBar = Math.max(1, toNumber(args.startBar, 1));
      const lengthBars = Math.max(0.25, toNumber(args.lengthBars, 4));
      const replaceInRange = args.replaceInRange !== false;
      const rangeStart = clamp((startBar - 1) * 4, 0, maxBeats - 0.125);
      const rangeEnd = Math.min(maxBeats, rangeStart + lengthBars * 4);
      const rawNotes = Array.isArray(args.notes) ? args.notes : [];

      const newNotes: LeadNote[] = [];
      for (const item of rawNotes) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const offset = toNumber(obj.beatOffset, -1);
        if (offset < 0 || rangeStart + offset >= rangeEnd) continue;
        const startBeat = Math.round((rangeStart + offset) * 16) / 16;
        const dur = clamp(
          Math.round(toNumber(obj.durationBeats, 0.5) * 16) / 16,
          0.125,
          rangeEnd - startBeat
        );
        newNotes.push({
          id: crypto.randomUUID(),
          midi: clamp(Math.round(toNumber(obj.midi, 69)), 36, 96),
          startBeat,
          durationBeats: dur,
          velocity: clamp(toNumber(obj.velocity, 0.9), 0.1, 1.0),
        });
      }

      const existing = store.project.leadTrack?.notes ?? [];
      const removeIds = replaceInRange
        ? existing
            .filter((n) => n.startBeat >= rangeStart - 0.001 && n.startBeat < rangeEnd - 0.001)
            .map((n) => n.id)
        : [];
      store.replaceLeadNotes(removeIds, newNotes);
      return `Lead: ${startBar}小節目から${lengthBars}小節に ${newNotes.length} ノート配置`;
    }

    case 'set_bass_notes': {
      const startBar = Math.max(1, toNumber(args.startBar, 1));
      const lengthBars = Math.max(0.25, toNumber(args.lengthBars, 4));
      const replaceInRange = args.replaceInRange !== false;
      const rangeStart = clamp((startBar - 1) * 4, 0, maxBeats - 0.125);
      const rangeEnd = Math.min(maxBeats, rangeStart + lengthBars * 4);
      const rawNotes = Array.isArray(args.notes) ? args.notes : [];

      if (replaceInRange) {
        const existing = store.project.bassTrack?.notes ?? [];
        for (const n of existing) {
          if (n.startBeat >= rangeStart - 0.001 && n.startBeat < rangeEnd - 0.001) {
            store.removeBassNote(n.id);
          }
        }
      }

      const newNotes: BassNote[] = [];
      for (const item of rawNotes) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const offset = toNumber(obj.beatOffset, -1);
        if (offset < 0 || rangeStart + offset >= rangeEnd) continue;
        const startBeat = Math.round((rangeStart + offset) * 16) / 16;
        const dur = clamp(
          Math.round(toNumber(obj.durationBeats, 0.5) * 16) / 16,
          0.125,
          rangeEnd - startBeat
        );
        newNotes.push({
          id: crypto.randomUUID(),
          midi: clamp(Math.round(toNumber(obj.midi, 41)), 24, 60),
          startBeat,
          durationBeats: dur,
          velocity: clamp(toNumber(obj.velocity, 0.95), 0.1, 1.0),
        });
      }

      store.addBassNotes(newNotes);
      return `Bass: ${startBar}小節目から${lengthBars}小節に ${newNotes.length} ノート配置`;
    }

    case 'add_builtin_fx': {
      const rawType = String(args.type ?? '') as BuiltinEventType;
      if (!VALID_BUILTIN_TYPES.includes(rawType)) {
        return `Builtin FXスキップ: 不明な種別 (${rawType})`;
      }
      const startBar = Math.max(1, toNumber(args.startBar, 1));
      const durationBars = Math.max(0.25, toNumber(args.durationBars, 4));
      const startBeat = clamp((startBar - 1) * 4, 0, maxBeats - 0.25);
      const durationBeats = clamp(durationBars * 4, 0.25, maxBeats - startBeat);
      const ev: BuiltinEvent = {
        id: crypto.randomUUID(),
        type: rawType,
        startBeat,
        durationBeats,
        volume: clamp(toNumber(args.volume, 1.0), 0.1, 1.5),
        params: {},
      };
      store.addBuiltinEvent(ev);
      return `Builtin FX追加: ${rawType} (${startBar}小節目〜 ${durationBars}小節分)`;
    }

    case 'set_sidechain': {
      const target = String(args.target ?? '');
      const amount =
        args.amount !== undefined ? clamp(toNumber(args.amount, 0.7), 0, 1) : undefined;
      const mode: SidechainMode | undefined =
        args.mode === 'kick' || args.mode === '4on4' ? args.mode : undefined;
      const curve: SidechainCurve | undefined =
        args.curve === 'linear' || args.curve === 'smooth' || args.curve === 'punch'
          ? args.curve
          : undefined;
      const releaseRatio =
        args.releaseRatio !== undefined
          ? clamp(toNumber(args.releaseRatio, 0.58), 0.15, 0.95)
          : undefined;

      if (VALID_BUILTIN_TYPES.includes(target as BuiltinEventType)) {
        if (amount !== undefined) {
          store.setBuiltinLaneDucking(target as BuiltinEventType, amount);
        }
        const patch: Record<string, unknown> = {};
        if (mode) patch.duckingMode = mode;
        if (curve) patch.duckingCurve = curve;
        if (releaseRatio !== undefined) patch.duckingReleaseRatio = releaseRatio;
        if (Object.keys(patch).length > 0) store.updateBuiltinTrack(patch);
        return `Sidechain更新: Builtin[${target}]`;
      }

      const commonPatch: Record<string, unknown> = {};
      if (amount !== undefined) commonPatch.duckingAmount = amount;
      if (mode) commonPatch.duckingMode = mode;
      if (curve) commonPatch.duckingCurve = curve;
      if (releaseRatio !== undefined) commonPatch.duckingReleaseRatio = releaseRatio;

      if (target === 'builtin') store.updateBuiltinTrack(commonPatch);
      else if (target === 'lead') store.updateLeadTrack(commonPatch);
      else if (target === 'bass') store.updateBassTrack(commonPatch);
      else if (target === 'vocalChop') store.updateVocalChopTrack(commonPatch);
      else if (target === 'oneShot') store.updateOneShotTrack(commonPatch);
      else return `Sidechainスキップ: 不明な対象 (${target})`;

      return `Sidechain更新: ${target}`;
    }

    default:
      return `未対応ツール: ${name}`;
  }
}