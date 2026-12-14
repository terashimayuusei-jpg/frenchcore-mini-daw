import React, { useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import {
  buildCleanedMidiNotes,
  parseMidiArrayBuffer,
  toBassNotes,
  toLeadNotes,
  type MidiImportOptions,
  type MidiMonoMode,
  type MidiScaleType,
  type MidiTimingMode,
  type ParsedMidiFile,
} from '../audio/MidiImporter';
import { resolveLeadTrack } from '../audio/LeadSynthEngine';
import { NOTE_NAMES } from '../audio/SynthPresets';

interface MidiImportPanelProps {
  onStatusMessage: (msg: string) => void;
}

type ImportTarget = 'lead' | 'bass';

export const MidiImportPanel: React.FC<MidiImportPanelProps> = ({
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const addLeadNotes = useProjectStore((s) => s.addLeadNotes);
  const clearLeadNotes = useProjectStore((s) => s.clearLeadNotes);
  const addBassNotes = useProjectStore((s) => s.addBassNotes);
  const clearBassNotes = useProjectStore((s) => s.clearBassNotes);

  const leadTrack = useMemo(
    () => resolveLeadTrack(project.leadTrack),
    [project.leadTrack]
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [collapsed, setCollapsed] = useState(true);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedMidi, setParsedMidi] = useState<ParsedMidiFile | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [target, setTarget] = useState<ImportTarget>('lead');
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [trackIndex, setTrackIndex] = useState<number>(-1);
  const [timingMode, setTimingMode] = useState<MidiTimingMode>('seconds');
  const [sourceBpm, setSourceBpm] = useState<number>(project.bpm);
  const [startBar, setStartBar] = useState<number>(0);
  const [minDurationBeats, setMinDurationBeats] = useState<number>(0.125);
  const [minVelocity, setMinVelocity] = useState<number>(0.2);
  const [quantizeBeats, setQuantizeBeats] = useState<number>(0.25);
  const [monoMode, setMonoMode] = useState<MidiMonoMode>('highest');
  const [scaleType, setScaleType] = useState<MidiScaleType>('none');
  const [keyRoot, setKeyRoot] = useState<number>(leadTrack.keyRoot);
  const [octaveShift, setOctaveShift] = useState<number>(0);
  const [trimLeadingSilence, setTrimLeadingSilence] = useState<boolean>(false);

  const loadMidiFile = async (file: File) => {
    setErrorText(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf);
      setParsedMidi(parsed);
      setFileName(file.name);
      setCollapsed(false);

      const nonEmpty = parsed.tracks.filter((t) => t.notes.length > 0);
      setTrackIndex(nonEmpty.length === 1 ? nonEmpty[0].index : -1);

      onStatusMessage(
        `MIDI「${file.name}」を読み込みました（全 ${parsed.tracks.reduce((a, t) => a + t.notes.length, 0)} 音）。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MIDIの読み込みに失敗しました。';
      setErrorText(msg);
      setParsedMidi(null);
    }
  };

  const clampRange =
    target === 'bass'
      ? { minMidi: 28, maxMidi: 48 } // E1 〜 C3（ベースの美味しい帯域）
      : { minMidi: 48, maxMidi: 88 }; // C3 〜 E6（リードの美味しい帯域）

  const importOptions: MidiImportOptions = useMemo(
    () => ({
      trackIndex,
      timingMode,
      sourceBpm,
      offsetBeats: startBar * 4,
      minDurationBeats,
      minVelocity,
      quantizeBeats,
      monoMode,
      scaleType,
      keyRoot,
      octaveShift,
      trimLeadingSilence,
    }),
    [
      trackIndex,
      timingMode,
      sourceBpm,
      startBar,
      minDurationBeats,
      minVelocity,
      quantizeBeats,
      monoMode,
      scaleType,
      keyRoot,
      octaveShift,
      trimLeadingSilence,
    ]
  );

  const rawNoteCount = useMemo(() => {
    if (!parsedMidi) return 0;
    if (trackIndex < 0) {
      return parsedMidi.tracks.reduce((sum, t) => sum + t.notes.length, 0);
    }
    return parsedMidi.tracks[trackIndex]?.notes.length ?? 0;
  }, [parsedMidi, trackIndex]);

  const previewCleaned = useMemo(() => {
    if (!parsedMidi) return [];
    return buildCleanedMidiNotes(parsedMidi, importOptions, clampRange);
  }, [parsedMidi, importOptions, clampRange.minMidi, clampRange.maxMidi]);

  const handleTargetChange = (nextTarget: ImportTarget) => {
    setTarget(nextTarget);
    setMonoMode(nextTarget === 'bass' ? 'lowest' : 'highest');
  };

  const handleApplyImport = () => {
    if (previewCleaned.length === 0) {
      onStatusMessage('インポート対象のノートが0件です。フィルタ条件を緩めてください。');
      return;
    }

    if (target === 'lead') {
      if (replaceExisting) clearLeadNotes();
      const leadNotes = toLeadNotes(previewCleaned);
      addLeadNotes(leadNotes);
      onStatusMessage(
        `Lead Synth に ${leadNotes.length} 音をインポートしました（${startBar + 1}小節目〜）。`
      );
    } else {
      if (replaceExisting) clearBassNotes();
      const bassNotes = toBassNotes(previewCleaned);
      addBassNotes(bassNotes);
      onStatusMessage(
        `Bass Synth に ${bassNotes.length} 音をインポートしました（${startBar + 1}小節目〜）。`
      );
    }
  };

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void loadMidiFile(file);
      }}
      className={`bg-neutral-900 border rounded-xl overflow-hidden text-xs select-none transition-colors ${
        isDraggingFile ? 'border-sky-400 bg-sky-950/20' : 'border-neutral-800'
      }`}
    >
      {/* ヘッダー */}
      <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-sky-300">
            MIDI Import (UVR → Basic Pitch 自動打ち込み)
          </span>
          {fileName && (
            <span className="text-[10px] px-2 py-0.5 rounded bg-neutral-800 text-neutral-200 font-mono">
              {fileName}
            </span>
          )}
          {parsedMidi && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-mono">
              {rawNoteCount} → {previewCleaned.length} notes
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mid,.midi"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void loadMidiFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px]"
          >
            .mid を読み込む
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[10px]"
          >
            {collapsed ? '開く' : '折りたたむ'}
          </button>
        </div>
      </div>

      {/* 本体 */}
      {!collapsed && (
        <div className="p-3 space-y-3">
          {errorText && (
            <div className="p-2 rounded bg-red-950/60 border border-red-700 text-red-200 text-[11px]">
              {errorText}
            </div>
          )}

          {!parsedMidi ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border border-dashed border-neutral-700 hover:border-sky-500 rounded-lg p-4 text-center cursor-pointer text-neutral-400 space-y-1"
            >
              <div className="font-semibold text-neutral-200">
                ここに .mid ファイルをドロップ（またはクリックして選択）
              </div>
              <div className="text-[10px] text-neutral-500">
                UVRで分離したボーカル／メロディを Spotify Basic Pitch 等で .mid 化して読み込むと、ゴミ除去・クオンタイズ付きで Lead / Bass へ流し込めます。
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[10px]">
                {/* 1. 流し込み先 & タイミング換算 */}
                <div className="space-y-2 bg-neutral-950/70 border border-neutral-800 rounded-lg p-2.5">
                  <div className="font-bold text-sky-300 uppercase">
                    1. Target &amp; Timing
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-400">流し込み先</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => handleTargetChange('lead')}
                        className={`px-2 py-0.5 rounded font-bold ${
                          target === 'lead'
                            ? 'bg-sky-500 text-neutral-950'
                            : 'bg-neutral-800 text-neutral-300'
                        }`}
                      >
                        Lead Synth
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTargetChange('bass')}
                        className={`px-2 py-0.5 rounded font-bold ${
                          target === 'bass'
                            ? 'bg-emerald-500 text-neutral-950'
                            : 'bg-neutral-800 text-neutral-300'
                        }`}
                      >
                        Bass Synth
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-400">時間解釈</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setTimingMode('seconds')}
                        className={`px-1.5 py-0.5 rounded font-bold ${
                          timingMode === 'seconds'
                            ? 'bg-pink-500 text-neutral-950'
                            : 'bg-neutral-800 text-neutral-400'
                        }`}
                      >
                        Basic Pitch (実時間)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTimingMode('beats')}
                        className={`px-1.5 py-0.5 rounded font-bold ${
                          timingMode === 'beats'
                            ? 'bg-pink-500 text-neutral-950'
                            : 'bg-neutral-800 text-neutral-400'
                        }`}
                      >
                        DAW拍そのまま
                      </button>
                    </div>
                  </div>

                  {timingMode === 'seconds' && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-neutral-400">
                        素材WAVの原曲BPM
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={60}
                          max={300}
                          step={0.5}
                          value={sourceBpm}
                          onChange={(e) => setSourceBpm(Number(e.target.value) || 120)}
                          className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-neutral-100 text-right"
                        />
                        <button
                          type="button"
                          onClick={() => setSourceBpm(project.bpm)}
                          className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300"
                        >
                          現在({project.bpm})
                        </button>
                      </div>
                    </label>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-400">配置開始小節</span>
                    <input
                      type="number"
                      min={1}
                      max={project.totalBars}
                      value={startBar + 1}
                      onChange={(e) =>
                        setStartBar(Math.max(0, (Number(e.target.value) || 1) - 1))
                      }
                      className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-neutral-100 text-right"
                    />
                  </div>

                  {parsedMidi.tracks.filter((t) => t.notes.length > 0).length > 1 && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-neutral-400">MIDIトラック</span>
                      <select
                        value={trackIndex}
                        onChange={(e) => setTrackIndex(Number(e.target.value))}
                        className="bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 text-neutral-100 max-w-[140px]"
                      >
                        <option value={-1}>すべて統合</option>
                        {parsedMidi.tracks
                          .filter((t) => t.notes.length > 0)
                          .map((t) => (
                            <option key={t.index} value={t.index}>
                              {t.name} ({t.notes.length})
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* 2. 自動クリーニング（ゴミ除去 & クオンタイズ） */}
                <div className="space-y-2 bg-neutral-950/70 border border-neutral-800 rounded-lg p-2.5">
                  <div className="font-bold text-amber-300 uppercase">
                    2. Auto Cleanup
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-400">クオンタイズ</span>
                    <select
                      value={quantizeBeats}
                      onChange={(e) => setQuantizeBeats(Number(e.target.value))}
                      className="bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-neutral-100"
                    >
                      <option value={0}>OFF</option>
                      <option value={0.5}>1/8 拍</option>
                      <option value={0.25}>1/16 拍（推奨）</option>
                      <option value={0.125}>1/32 拍</option>
                    </select>
                  </div>

                  <label className="block">
                    <div className="flex justify-between text-neutral-400">
                      <span>最短ノート長（ゴミ除去）</span>
                      <span className="font-mono text-amber-200">
                        {minDurationBeats === 0
                          ? 'OFF'
                          : `1/${Math.round(4 / minDurationBeats)} 音符`}
                      </span>
                    </div>
                    <select
                      value={minDurationBeats}
                      onChange={(e) => setMinDurationBeats(Number(e.target.value))}
                      className="w-full mt-0.5 bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 font-mono text-neutral-100"
                    >
                      <option value={0}>フィルタなし</option>
                      <option value={0.0625}>1/64 未満を削除</option>
                      <option value={0.125}>1/32 未満を削除（推奨）</option>
                      <option value={0.25}>1/16 未満を削除</option>
                    </select>
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-neutral-400">
                      <span>弱音カット (Velocity)</span>
                      <span className="font-mono text-amber-200">
                        {Math.round(minVelocity * 100)}% 未満を除去
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.7}
                      step={0.05}
                      value={minVelocity}
                      onChange={(e) => setMinVelocity(Number(e.target.value))}
                      className="w-full accent-amber-400"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-400">単音化</span>
                    <select
                      value={monoMode}
                      onChange={(e) => setMonoMode(e.target.value as MidiMonoMode)}
                      className="bg-neutral-900 border border-neutral-700 rounded px-1.5 py-0.5 text-neutral-100"
                    >
                      <option value="off">和音そのまま</option>
                      <option value="highest">単音化（高音優先・Lead向け）</option>
                      <option value="lowest">単音化（低音優先・Bass向け）</option>
                    </select>
                  </div>
                </div>

                {/* 3. スケール補正 & オクターブ & 実行 */}
                <div className="space-y-2 bg-neutral-950/70 border border-neutral-800 rounded-lg p-2.5 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="font-bold text-emerald-300 uppercase">
                      3. Pitch &amp; Apply
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="text-neutral-400">スケール補正</span>
                      <div className="flex gap-1">
                        <select
                          value={keyRoot}
                          onChange={(e) => setKeyRoot(Number(e.target.value))}
                          className="bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 font-mono text-neutral-100"
                        >
                          {NOTE_NAMES.map((name, idx) => (
                            <option key={name} value={idx}>
                              {name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={scaleType}
                          onChange={(e) => setScaleType(e.target.value as MidiScaleType)}
                          className="bg-neutral-900 border border-neutral-700 rounded px-1 py-0.5 text-neutral-100"
                        >
                          <option value="none">補正なし</option>
                          <option value="minor">Minor</option>
                          <option value="major">Major</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-400">オクターブ調整</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setOctaveShift((v) => Math.max(-3, v - 1))}
                          className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono"
                        >
                          -1
                        </button>
                        <span className="w-8 text-center font-mono text-emerald-300 font-bold">
                          {octaveShift > 0 ? `+${octaveShift}` : octaveShift}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOctaveShift((v) => Math.min(3, v + 1))}
                          className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 font-mono"
                        >
                          +1
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3 pt-0.5 text-neutral-300">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={replaceExisting}
                          onChange={(e) => setReplaceExisting(e.target.checked)}
                          className="accent-sky-400"
                        />
                        既存ノートを置換
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={trimLeadingSilence}
                          onChange={(e) => setTrimLeadingSilence(e.target.checked)}
                          className="accent-sky-400"
                        />
                        先頭無音を詰める
                      </label>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyImport}
                    disabled={previewCleaned.length === 0}
                    className={`w-full py-1.5 rounded font-bold text-[11px] transition-colors ${
                      target === 'lead'
                        ? 'bg-sky-500 hover:bg-sky-400 text-neutral-950 disabled:bg-neutral-800 disabled:text-neutral-500'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-neutral-950 disabled:bg-neutral-800 disabled:text-neutral-500'
                    }`}
                  >
                    {target === 'lead' ? 'Lead Synth' : 'Bass Synth'} に {previewCleaned.length} 音を流し込む
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};