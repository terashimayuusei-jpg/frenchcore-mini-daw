import type { BassNote, LeadNote } from '../types/project';

export interface ParsedMidiNote {
  midi: number;
  startTick: number;
  endTick: number;
  startSec: number;
  endSec: number;
  velocity: number; // 0 ~ 1
  channel: number;
}

export interface ParsedMidiTrack {
  index: number;
  name: string;
  notes: ParsedMidiNote[];
}

export interface ParsedMidiFile {
  format: number;
  ticksPerQuarterNote: number;
  tracks: ParsedMidiTrack[];
  detectedInitialBpm: number;
  durationSec: number;
}

export type MidiTimingMode = 'seconds' | 'beats';
export type MidiScaleType = 'none' | 'minor' | 'major';
export type MidiMonoMode = 'off' | 'highest' | 'lowest';

export interface MidiImportOptions {
  /** -1 = 全トラック統合, 0以上 = 指定トラックインデックス */
  trackIndex: number;
  /** 'seconds' = Basic Pitch等の実時間MIDI向け（原曲BPM換算）, 'beats' = DAW書き出しMIDI向け */
  timingMode: MidiTimingMode;
  /** timingMode === 'seconds' のときの素材WAVの原曲BPM */
  sourceBpm: number;
  /** 流し込み先の開始位置（拍） */
  offsetBeats: number;
  /** 最短ノート長フィルタ（拍）。これ未満のゴミ誤検出を削除 */
  minDurationBeats: number;
  /** 最小ベロシティフィルタ (0 ~ 1) */
  minVelocity: number;
  /** クオンタイズ幅（拍）。0 = クオンタイズ無し */
  quantizeBeats: number;
  /** 単音化モード（Leadはhighest、Bassはlowestがおすすめ） */
  monoMode: MidiMonoMode;
  /** スケールスナップ */
  scaleType: MidiScaleType;
  /** キーのルート (0=C .. 11=B) */
  keyRoot: number;
  /** オクターブ移動 (-3 ~ +3) */
  octaveShift: number;
  /** 先頭の無音空白を自動で詰めて0拍目から始める */
  trimLeadingSilence: boolean;
}

export interface CleanedNote {
  midi: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
}

const SCALE_INTERVALS: Record<Exclude<MidiScaleType, 'none'>, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
};

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function readVlq(view: DataView, state: { offset: number }, endOffset: number): number {
  let value = 0;
  for (let i = 0; i < 4 && state.offset < endOffset; i++) {
    const byte = view.getUint8(state.offset++);
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

/**
 * 標準MIDIファイル (.mid / SMF Format 0 & 1) をパース
 */
export function parseMidiArrayBuffer(buffer: ArrayBuffer): ParsedMidiFile {
  const view = new DataView(buffer);
  if (buffer.byteLength < 14 || readAscii(view, 0, 4) !== 'MThd') {
    throw new Error('有効なMIDIファイル（MThdヘッダ）ではありません。');
  }

  const headerLen = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const trackCount = view.getUint16(10, false);
  const rawDivision = view.getUint16(12, false);

  if ((rawDivision & 0x8000) !== 0) {
    throw new Error('SMPTEタイムコード形式のMIDIは非対応です（一般的なPPQ形式を使用してください）。');
  }
  const tpq = Math.max(1, rawDivision);

  const tempoEvents: Array<{ tick: number; usPerQuarter: number }> = [
    { tick: 0, usPerQuarter: 500000 }, // 初期120 BPM
  ];

  interface RawTrackNotes {
    index: number;
    name: string;
    notes: Array<{
      midi: number;
      startTick: number;
      endTick: number;
      velocity: number;
      channel: number;
    }>;
  }

  const rawTracks: RawTrackNotes[] = [];
  let offset = 8 + headerLen;

  for (let t = 0; t < trackCount && offset + 8 <= buffer.byteLength; t++) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLen = view.getUint32(offset + 4, false);
    const trackStart = offset + 8;
    const trackEnd = Math.min(buffer.byteLength, trackStart + chunkLen);
    offset = trackEnd;

    if (chunkId !== 'MTrk') continue;

    const cursor = { offset: trackStart };
    let tick = 0;
    let runningStatus = 0;
    let trackName = `Track ${t + 1}`;

    const activeNotes = new Map<
      string,
      Array<{ startTick: number; velocity: number; channel: number; midi: number }>
    >();
    const finishedNotes: RawTrackNotes['notes'] = [];

    const closeNote = (ch: number, midi: number, endTick: number) => {
      const key = `${ch}:${midi}`;
      const list = activeNotes.get(key);
      if (!list || list.length === 0) return;
      const open = list.shift()!;
      finishedNotes.push({
        midi: open.midi,
        startTick: open.startTick,
        endTick: Math.max(open.startTick + 1, endTick),
        velocity: open.velocity,
        channel: open.channel,
      });
    };

    while (cursor.offset < trackEnd) {
      const delta = readVlq(view, cursor, trackEnd);
      tick += delta;
      if (cursor.offset >= trackEnd) break;

      const peek = view.getUint8(cursor.offset);
      let status: number;
      if ((peek & 0x80) !== 0) {
        status = peek;
        cursor.offset++;
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        // Meta event
        if (cursor.offset >= trackEnd) break;
        const metaType = view.getUint8(cursor.offset++);
        const metaLen = readVlq(view, cursor, trackEnd);
        const dataStart = cursor.offset;
        const dataEnd = Math.min(trackEnd, dataStart + metaLen);

        if (metaType === 0x51 && metaLen === 3 && dataStart + 3 <= trackEnd) {
          const us =
            (view.getUint8(dataStart) << 16) |
            (view.getUint8(dataStart + 1) << 8) |
            view.getUint8(dataStart + 2);
          if (us > 0) tempoEvents.push({ tick, usPerQuarter: us });
        } else if (metaType === 0x03 && metaLen > 0) {
          try {
            const bytes = new Uint8Array(buffer, dataStart, dataEnd - dataStart);
            const decoded = new TextDecoder('utf-8').decode(bytes).trim();
            if (decoded) trackName = decoded;
          } catch {
            // デコード不可時はデフォルト名のまま
          }
        } else if (metaType === 0x2f) {
          cursor.offset = dataEnd;
          break;
        }
        cursor.offset = dataEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        // SysEx
        runningStatus = 0;
        const sysLen = readVlq(view, cursor, trackEnd);
        cursor.offset = Math.min(trackEnd, cursor.offset + sysLen);
        continue;
      }

      const type = status & 0xf0;
      const channel = status & 0x0f;
      if (type < 0x80 || type > 0xe0) break;
      runningStatus = status;

      if (type === 0xc0 || type === 0xd0) {
        // 1データバイト
        cursor.offset = Math.min(trackEnd, cursor.offset + 1);
        continue;
      }

      // 2データバイト
      if (cursor.offset + 2 > trackEnd) break;
      const data1 = view.getUint8(cursor.offset++);
      const data2 = view.getUint8(cursor.offset++);

      if (type === 0x90 && data2 > 0) {
        const key = `${channel}:${data1}`;
        const list = activeNotes.get(key) ?? [];
        list.push({
          startTick: tick,
          velocity: Math.max(0.05, Math.min(1, data2 / 127)),
          channel,
          midi: data1,
        });
        activeNotes.set(key, list);
      } else if (type === 0x80 || (type === 0x90 && data2 === 0)) {
        closeNote(channel, data1, tick);
      }
    }

    // 閉じ忘れたノートをトラック末尾で安全にクローズ
    for (const list of activeNotes.values()) {
      for (const open of list) {
        finishedNotes.push({
          midi: open.midi,
          startTick: open.startTick,
          endTick: Math.max(open.startTick + Math.round(tpq / 4), tick),
          velocity: open.velocity,
          channel: open.channel,
        });
      }
    }

    rawTracks.push({
      index: rawTracks.length,
      name: trackName,
      notes: finishedNotes,
    });
  }

  // テンポマップの正規化（同一ティックは後勝ち）
  tempoEvents.sort((a, b) => a.tick - b.tick);
  const mergedTempos: Array<{ tick: number; usPerQuarter: number; secAtTick: number }> = [];
  for (const ev of tempoEvents) {
    const prev = mergedTempos[mergedTempos.length - 1];
    if (prev && prev.tick === ev.tick) {
      prev.usPerQuarter = ev.usPerQuarter;
    } else {
      const secAtTick = prev
        ? prev.secAtTick + ((ev.tick - prev.tick) / tpq) * (prev.usPerQuarter / 1_000_000)
        : 0;
      mergedTempos.push({ tick: ev.tick, usPerQuarter: ev.usPerQuarter, secAtTick });
    }
  }

  const tickToSec = (targetTick: number): number => {
    let seg = mergedTempos[0];
    for (let i = 1; i < mergedTempos.length; i++) {
      if (mergedTempos[i].tick <= targetTick) seg = mergedTempos[i];
      else break;
    }
    return seg.secAtTick + ((targetTick - seg.tick) / tpq) * (seg.usPerQuarter / 1_000_000);
  };

  let durationSec = 0;
  const tracks: ParsedMidiTrack[] = rawTracks.map((rt) => {
    const notes: ParsedMidiNote[] = rt.notes
      .map((n) => {
        const startSec = tickToSec(n.startTick);
        const endSec = Math.max(startSec + 0.005, tickToSec(n.endTick));
        if (endSec > durationSec) durationSec = endSec;
        return {
          ...n,
          startSec,
          endSec,
        };
      })
      .sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

    return { index: rt.index, name: rt.name, notes };
  });

  const firstTempo = mergedTempos[0]?.usPerQuarter ?? 500000;
  const detectedInitialBpm = Math.round((60_000_000 / firstTempo) * 10) / 10;

  return {
    format,
    ticksPerQuarterNote: tpq,
    tracks,
    detectedInitialBpm,
    durationSec,
  };
}

function snapMidiToScale(midi: number, keyRoot: number, scaleType: MidiScaleType): number {
  if (scaleType === 'none') return midi;
  const allowed = SCALE_INTERVALS[scaleType];
  const rel = (((midi - keyRoot) % 12) + 12) % 12;
  if (allowed.includes(rel)) return midi;

  // 最も近いスケール音へ寄せる（同距離なら下方向へ）
  for (let delta = 1; delta <= 6; delta++) {
    if (allowed.includes((rel - delta + 12) % 12)) return midi - delta;
    if (allowed.includes((rel + delta) % 12)) return midi + delta;
  }
  return midi;
}

/**
 * パース済みMIDIノートを、DAW用にクリーニング＆拍変換する
 */
export function buildCleanedMidiNotes(
  parsed: ParsedMidiFile,
  options: MidiImportOptions,
  clampRange: { minMidi: number; maxMidi: number }
): CleanedNote[] {
  const sourceNotes: ParsedMidiNote[] =
    options.trackIndex < 0
      ? parsed.tracks.flatMap((t) => t.notes)
      : (parsed.tracks[options.trackIndex]?.notes ?? []);

  if (sourceNotes.length === 0) return [];

  const tpq = parsed.ticksPerQuarterNote;
  const bpmForSec = Math.max(40, Math.min(300, options.sourceBpm));

  // 1. 拍変換 + 最小長さ/ベロシティフィルタ
  let notes: CleanedNote[] = [];
  for (const n of sourceNotes) {
    if (n.velocity < options.minVelocity) continue;

    const rawStartBeat =
      options.timingMode === 'seconds'
        ? n.startSec * (bpmForSec / 60)
        : n.startTick / tpq;
    const rawEndBeat =
      options.timingMode === 'seconds'
        ? n.endSec * (bpmForSec / 60)
        : n.endTick / tpq;
    const rawDur = rawEndBeat - rawStartBeat;
    if (rawDur < options.minDurationBeats) continue;

    notes.push({
      midi: n.midi,
      startBeat: rawStartBeat,
      durationBeats: rawDur,
      velocity: n.velocity,
    });
  }

  if (notes.length === 0) return [];

  // 2. 先頭無音の自動トリミング（任意）
  if (options.trimLeadingSilence) {
    const earliest = Math.min(...notes.map((n) => n.startBeat));
    const shift = Math.floor(earliest); // 小節・拍頭のリズム感を壊さないよう拍単位で詰める
    if (shift > 0) {
      notes = notes.map((n) => ({ ...n, startBeat: Math.max(0, n.startBeat - shift) }));
    }
  }

  // 3. クオンタイズ & スケールスナップ & オクターブ補正 & オフセット加算
  const q = options.quantizeBeats;
  notes = notes.map((n) => {
    const startQ = q > 0 ? Math.round(n.startBeat / q) * q : n.startBeat;
    const durQ =
      q > 0 ? Math.max(q, Math.round(n.durationBeats / q) * q) : Math.max(0.0625, n.durationBeats);

    let midi = n.midi + options.octaveShift * 12;
    midi = snapMidiToScale(midi, options.keyRoot, options.scaleType);

    // ターゲット楽器の音域に自動オクターブ収束
    while (midi < clampRange.minMidi) midi += 12;
    while (midi > clampRange.maxMidi) midi -= 12;

    return {
      midi,
      startBeat: Math.max(0, Math.round((startQ + options.offsetBeats) * 1000) / 1000),
      durationBeats: Math.round(durQ * 1000) / 1000,
      velocity: Math.max(0.1, Math.min(1, Math.round(n.velocity * 100) / 100)),
    };
  });

  // 4. 同時刻・同音程の重複ノート除去
  notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  const deduped: CleanedNote[] = [];
  for (const n of notes) {
    const dup = deduped.find(
      (d) => d.midi === n.midi && Math.abs(d.startBeat - n.startBeat) < 0.03
    );
    if (dup) {
      dup.durationBeats = Math.max(dup.durationBeats, n.durationBeats);
      dup.velocity = Math.max(dup.velocity, n.velocity);
    } else {
      deduped.push({ ...n });
    }
  }

  if (options.monoMode === 'off') {
    return deduped;
  }

  // 5. モノフォニック化（和音誤検出や重なりを解消してリード/ベース向きに整形）
  const grouped: CleanedNote[] = [];
  for (const n of deduped) {
    const last = grouped[grouped.length - 1];
    if (last && Math.abs(last.startBeat - n.startBeat) < 0.03) {
      // 同時発音は高音優先 or 低音優先で1音だけ残す
      const shouldReplace =
        options.monoMode === 'highest' ? n.midi > last.midi : n.midi < last.midi;
      if (shouldReplace) {
        grouped[grouped.length - 1] = n;
      }
    } else {
      grouped.push(n);
    }
  }

  // 前のノートが次のノートに被っていたら自動で切り詰める
  for (let i = 0; i < grouped.length - 1; i++) {
    const curr = grouped[i];
    const next = grouped[i + 1];
    if (curr.startBeat + curr.durationBeats > next.startBeat) {
      curr.durationBeats = Math.max(
        0.0625,
        Math.round((next.startBeat - curr.startBeat) * 1000) / 1000
      );
    }
  }

  return grouped;
}

export function toLeadNotes(cleaned: CleanedNote[]): LeadNote[] {
  return cleaned.map((n) => ({
    id: crypto.randomUUID(),
    midi: Math.max(36, Math.min(96, n.midi)),
    startBeat: n.startBeat,
    durationBeats: n.durationBeats,
    velocity: n.velocity,
  }));
}

export function toBassNotes(cleaned: CleanedNote[]): BassNote[] {
  return cleaned.map((n) => ({
    id: crypto.randomUUID(),
    midi: Math.max(24, Math.min(60, n.midi)),
    startBeat: n.startBeat,
    durationBeats: n.durationBeats,
    velocity: n.velocity,
    slide: false,
  }));
}