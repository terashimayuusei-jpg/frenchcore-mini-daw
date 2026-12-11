import React, { useEffect, useRef } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';

interface TransportBarProps {
  isPlaying: boolean;
  isExporting: boolean;
  statusMessage: string;
  saveStatus: 'loading' | 'saving' | 'saved' | 'error';
  onPlayPause: () => void;
  onStop: () => void;
  onExportWav: (loopOnly: boolean) => void;
  onExportJson: () => void;
  onImportJson: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNewProject: () => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  isExporting,
  statusMessage,
  saveStatus,
  onPlayPause,
  onStop,
  onExportWav,
  onExportJson,
  onImportJson,
  onNewProject,
}) => {
  const project = useProjectStore((s) => s.project);
  const setProjectName = useProjectStore((s) => s.setProjectName);
  const setBpm = useProjectStore((s) => s.setBpm);
  const setLoop = useProjectStore((s) => s.setLoop);
  const updateMaster = useProjectStore((s) => s.updateMaster);

  const timeDisplayRef = useRef<HTMLSpanElement | null>(null);

  // 再生位置のテキスト表示をReact再描画なしで60fps更新
  useEffect(() => {
    let rafId = 0;
    const updateClock = () => {
      if (timeDisplayRef.current) {
        const beat = audioEngine.getCurrentBeat();
        const bar = Math.floor(beat / 4) + 1;
        const beatInBar = (beat % 4) + 1;
        timeDisplayRef.current.textContent = `Bar ${String(bar).padStart(2, '0')}.${beatInBar.toFixed(1)}`;
      }
      rafId = requestAnimationFrame(updateClock);
    };
    rafId = requestAnimationFrame(updateClock);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleUndo = () => useProjectStore.temporal.getState().undo();
  const handleRedo = () => useProjectStore.temporal.getState().redo();

  const saveLabel =
    saveStatus === 'loading'
      ? '復元中...'
      : saveStatus === 'saving'
        ? '保存中...'
        : saveStatus === 'error'
          ? '保存失敗'
          : '自動保存済';

  const saveBadgeClass =
    saveStatus === 'error'
      ? 'text-red-400 border-red-800 bg-red-950/40'
      : saveStatus === 'saved'
        ? 'text-emerald-400 border-emerald-900 bg-emerald-950/30'
        : 'text-amber-300 border-amber-800 bg-amber-950/30';

  return (
    <header className="bg-neutral-900 border border-neutral-800 rounded-xl p-3 space-y-3">
      {/* 上段：タイトル・プロジェクト名・保存/読込・WAV書出 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="text-sm font-black tracking-tight text-pink-400 shrink-0">
            FRENCHCORE DAW
          </span>
          <input
            type="text"
            value={project.name}
            onChange={(e) => setProjectName(e.target.value)}
            aria-label="プロジェクト名"
            className="px-2 py-1 text-xs font-semibold bg-neutral-950 border border-neutral-800 focus:border-pink-500 rounded outline-none w-48 sm:w-56"
          />
          <span
            className={`px-2 py-0.5 text-[10px] font-mono rounded border ${saveBadgeClass}`}
          >
            {saveLabel}
          </span>
          <span className="text-xs text-neutral-400 truncate max-w-md hidden lg:inline">
            {statusMessage}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="px-2 py-1 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700"
          >
            Undo
          </button>
          <button
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="px-2 py-1 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700"
          >
            Redo
          </button>

          <div className="w-px h-4 bg-neutral-700 mx-0.5" />

          <button
            onClick={onExportJson}
            className="px-2.5 py-1 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700 text-neutral-200"
          >
            JSON保存
          </button>
          <label className="px-2.5 py-1 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700 text-neutral-200 cursor-pointer">
            JSON読込
            <input
              type="file"
              accept="application/json,.json"
              onChange={onImportJson}
              className="hidden"
            />
          </label>
          <button
            onClick={onNewProject}
            className="px-2 py-1 text-xs bg-neutral-900 hover:bg-red-950/70 text-neutral-400 hover:text-red-300 rounded border border-neutral-800"
            title="プロジェクトと保存済み音声を初期化"
          >
            新規
          </button>

          <div className="w-px h-4 bg-neutral-700 mx-0.5" />

          <button
            onClick={() => onExportWav(true)}
            disabled={isExporting}
            className="px-2.5 py-1 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded"
          >
            {isExporting ? '書出中...' : 'ループWAV書出'}
          </button>
          <button
            onClick={() => onExportWav(false)}
            disabled={isExporting}
            className="px-2.5 py-1 text-xs font-semibold bg-sky-600 hover:bg-sky-500 disabled:opacity-50 rounded"
          >
            全体WAV書出 (24bit)
          </button>
        </div>
      </div>

      {/* 下段：トランスポート・BPM・ループ・マスター */}
      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-neutral-800">
        <div className="flex items-center gap-1.5">
          <button
            onClick={onPlayPause}
            className={`px-4 py-1.5 text-xs font-bold rounded transition-colors ${
              isPlaying
                ? 'bg-amber-500 text-neutral-950 hover:bg-amber-400'
                : 'bg-pink-600 text-white hover:bg-pink-500'
            }`}
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            onClick={onStop}
            className="px-3 py-1.5 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700"
          >
            Stop
          </button>
          <span
            ref={timeDisplayRef}
            className="ml-1 px-2.5 py-1 bg-neutral-950 border border-neutral-800 rounded font-mono text-xs text-pink-400 min-w-[92px] text-center"
          >
            Bar 01.1.0
          </span>
        </div>

        <label className="flex items-center gap-1.5 text-xs">
          <span className="text-neutral-400">BPM</span>
          <input
            type="number"
            min={100}
            max={260}
            value={project.bpm}
            onChange={(e) => setBpm(Number(e.target.value) || 200)}
            className="w-16 px-2 py-1 bg-neutral-950 border border-neutral-700 rounded text-center font-mono text-xs"
          />
        </label>

        <div className="flex items-center gap-1.5 text-xs">
          <label className="flex items-center gap-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={project.loopEnabled}
              onChange={(e) => setLoop(e.target.checked)}
              className="accent-pink-500"
            />
            <span className="text-neutral-300">Loop</span>
          </label>
          <input
            type="number"
            min={0}
            max={Math.max(0, project.loopEndBeat - 4)}
            step={4}
            value={project.loopStartBeat}
            onChange={(e) => setLoop(project.loopEnabled, Number(e.target.value))}
            className="w-14 px-1.5 py-1 bg-neutral-950 border border-neutral-700 rounded text-center font-mono"
            title="ループ開始拍"
          />
          <span className="text-neutral-500">〜</span>
          <input
            type="number"
            min={project.loopStartBeat + 4}
            max={project.totalBars * 4}
            step={4}
            value={project.loopEndBeat}
            onChange={(e) =>
              setLoop(project.loopEnabled, project.loopStartBeat, Number(e.target.value))
            }
            className="w-14 px-1.5 py-1 bg-neutral-950 border border-neutral-700 rounded text-center font-mono"
            title="ループ終了拍"
          />
          <span className="text-neutral-500">拍</span>
        </div>

        <div className="flex items-center gap-3 ml-auto text-xs">
          <label className="flex items-center gap-1.5">
            <span className="text-neutral-400">Clipper</span>
            <input
              type="range"
              min={1}
              max={4}
              step={0.1}
              value={project.master.clipperDrive}
              onChange={(e) =>
                updateMaster({ clipperDrive: Number(e.target.value) })
              }
              className="w-20 accent-pink-500"
            />
            <span className="font-mono w-7 text-neutral-300">
              {project.master.clipperDrive.toFixed(1)}
            </span>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-neutral-400">Master</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={project.master.volume}
              onChange={(e) => updateMaster({ volume: Number(e.target.value) })}
              className="w-20 accent-pink-500"
            />
            <span className="font-mono w-9 text-neutral-300">
              {Math.round(project.master.volume * 100)}%
            </span>
          </label>
        </div>
      </div>

      <p className="text-[11px] text-neutral-400 lg:hidden">{statusMessage}</p>
    </header>
  );
};