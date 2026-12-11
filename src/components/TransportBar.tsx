import React, { useEffect, useRef } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';

interface TransportBarProps {
  isPlaying: boolean;
  isExporting: boolean;
  isStretching: boolean;
  statusMessage: string;
  saveStatus: 'loading' | 'saving' | 'saved' | 'error';
  onPlayPause: () => void;
  onStop: () => void;
  onExportWav: (loopOnly: boolean) => void;
  onExportJson: () => void;
  onImportJson: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNewProject: () => void;
}

const METER_WIDTH = 152;
const METER_HEIGHT = 28;
const MIN_DB = -48;

function linearToMeterNorm(peak: number): number {
  if (peak <= 1e-5) return 0;
  const db = 20 * Math.log10(peak);
  return Math.max(0, Math.min(1, (db - MIN_DB) / (0 - MIN_DB)));
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  isExporting,
  isStretching,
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
  const meterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clipLampRef = useRef<HTMLButtonElement | null>(null);

  // 再生位置テキスト＋マスターCanvasピークメーターをReact再描画なしで60fps更新
  useEffect(() => {
    let rafId = 0;
    let displayL = 0;
    let displayR = 0;
    let holdL = 0;
    let holdR = 0;
    let holdTimerL = 0;
    let holdTimerR = 0;
    let prevClipped = false;

    const canvas = meterCanvasRef.current;
    const ctx = canvas?.getContext('2d') ?? null;
    if (canvas) {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(METER_WIDTH * dpr);
      canvas.height = Math.floor(METER_HEIGHT * dpr);
    }

    const tick = () => {
      // 1. クロック表示更新
      if (timeDisplayRef.current) {
        const beat = audioEngine.getCurrentBeat();
        const bar = Math.floor(beat / 4) + 1;
        const beatInBar = (beat % 4) + 1;
        timeDisplayRef.current.textContent = `Bar ${String(bar).padStart(2, '0')}.${beatInBar.toFixed(1)}`;
      }

      // 2. マスターレベルメーター描画
      const { peakL, peakR, clipped } = audioEngine.getMasterMeterLevels();
      const normL = linearToMeterNorm(peakL);
      const normR = linearToMeterNorm(peakR);

      // 素早いアタック・滑らかなフォールバック
      displayL = normL > displayL ? normL : Math.max(0, displayL - 0.025);
      displayR = normR > displayR ? normR : Math.max(0, displayR - 0.025);

      if (normL >= holdL) {
        holdL = normL;
        holdTimerL = 42;
      } else if (holdTimerL > 0) {
        holdTimerL--;
      } else {
        holdL = Math.max(displayL, holdL - 0.012);
      }

      if (normR >= holdR) {
        holdR = normR;
        holdTimerR = 42;
      } else if (holdTimerR > 0) {
        holdTimerR--;
      } else {
        holdR = Math.max(displayR, holdR - 0.012);
      }

      if (canvas && ctx) {
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 背景
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, METER_WIDTH, METER_HEIGHT);

        const barLeft = 14;
        const barWidth = METER_WIDTH - barLeft - 4;
        const barHeight = 7;
        const topL = 3;
        const topR = 13;

        // L/R ラベル
        ctx.fillStyle = '#71717a';
        ctx.font = 'bold 8px ui-monospace, monospace';
        ctx.fillText('L', 4, topL + 6.5);
        ctx.fillText('R', 4, topR + 6.5);

        // トラック溝
        ctx.fillStyle = '#18181b';
        ctx.fillRect(barLeft, topL, barWidth, barHeight);
        ctx.fillRect(barLeft, topR, barWidth, barHeight);

        // グラデーション（緑 -> 黄 -> 赤）
        const grad = ctx.createLinearGradient(barLeft, 0, barLeft + barWidth, 0);
        grad.addColorStop(0.0, '#10b981');
        grad.addColorStop(0.68, '#22c55e');
        grad.addColorStop(0.84, '#f59e0b');
        grad.addColorStop(0.96, '#ef4444');
        grad.addColorStop(1.0, '#ff1f4b');

        ctx.fillStyle = grad;
        if (displayL > 0.002) {
          ctx.fillRect(barLeft, topL, Math.round(displayL * barWidth), barHeight);
        }
        if (displayR > 0.002) {
          ctx.fillRect(barLeft, topR, Math.round(displayR * barWidth), barHeight);
        }

        // ピークホールド線
        if (holdL > 0.01) {
          const hx = barLeft + Math.min(barWidth - 2, Math.round(holdL * barWidth));
          ctx.fillStyle = holdL > 0.94 ? '#fca5a5' : '#e4e4e7';
          ctx.fillRect(hx, topL, 2, barHeight);
        }
        if (holdR > 0.01) {
          const hx = barLeft + Math.min(barWidth - 2, Math.round(holdR * barWidth));
          ctx.fillStyle = holdR > 0.94 ? '#fca5a5' : '#e4e4e7';
          ctx.fillRect(hx, topR, 2, barHeight);
        }

        // セグメント区切り & 目盛線 (-24, -12, -6, 0dB)
        const marks = [-24, -12, -6, 0];
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        for (const db of marks) {
          const mx = barLeft + Math.round(((db - MIN_DB) / (0 - MIN_DB)) * barWidth);
          ctx.fillRect(mx, 22, 1, 4);
        }
      }

      // 3. クリッピング警告ランプのDOMクラス更新（状態変化時のみ）
      if (clipLampRef.current && clipped !== prevClipped) {
        prevClipped = clipped;
        if (clipped) {
          clipLampRef.current.dataset.clipped = 'true';
          clipLampRef.current.className =
            'px-1.5 h-7 rounded border text-[9px] font-mono font-black tracking-tight transition-colors bg-red-600 border-red-400 text-white shadow-[0_0_10px_rgba(239,68,68,0.8)] cursor-pointer';
        } else {
          clipLampRef.current.dataset.clipped = 'false';
          clipLampRef.current.className =
            'px-1.5 h-7 rounded border text-[9px] font-mono font-bold tracking-tight transition-colors bg-neutral-950 border-neutral-800 text-neutral-500 hover:text-neutral-300 cursor-pointer';
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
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
      {/* 上段：タイトル・プロジェクト名・保存状態・ストレッチ処理インジケーター・書き出し */}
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
            className="px-2 py-1 text-xs font-semibold bg-neutral-950 border border-neutral-800 focus:border-pink-500 rounded outline-none w-44 sm:w-52"
          />
          <span
            className={`px-2 py-0.5 text-[10px] font-mono rounded border ${saveBadgeClass}`}
          >
            {saveLabel}
          </span>
          {isStretching && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded border border-violet-500/70 bg-violet-950/70 text-violet-200 animate-pulse">
              <span className="w-2 h-2 rounded-full bg-violet-400" />
              タイムストレッチ処理中...
            </span>
          )}
          <span className="text-xs text-neutral-400 truncate max-w-md hidden xl:inline">
            {statusMessage}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={handleUndo}
            title="Undo (Ctrl/Cmd+Z)"
            className="px-2 py-1 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700"
          >
            Undo
          </button>
          <button
            onClick={handleRedo}
            title="Redo (Ctrl/Cmd+Shift+Z)"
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

      {/* 下段：トランスポート・BPM・ループ・マスター・リアルタイムレベルメーター */}
      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-neutral-800">
        <div className="flex items-center gap-1.5">
          <button
            onClick={onPlayPause}
            title="再生 / 一時停止 (Space)"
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

        <div className="flex flex-wrap items-center gap-3 ml-auto text-xs">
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
              className="w-16 accent-pink-500"
            />
            <span className="font-mono w-6 text-neutral-300">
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
              className="w-16 accent-pink-500"
            />
            <span className="font-mono w-9 text-neutral-300">
              {Math.round(project.master.volume * 100)}%
            </span>
          </label>

          {/* マスターバス用 リアルタイムステレオピークメーター＋クリッピング警告ランプ */}
          <div
            className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded-md p-0.5"
            title="マスターL/Rピークメーター（CLIPランプクリックで警告リセット）"
          >
            <canvas
              ref={meterCanvasRef}
              onClick={() => audioEngine.resetClipIndicator()}
              style={{ width: METER_WIDTH, height: METER_HEIGHT }}
              className="block rounded cursor-pointer"
            />
            <button
              ref={clipLampRef}
              type="button"
              onClick={() => audioEngine.resetClipIndicator()}
              title="クリッピング警告ランプ（クリックでリセット）"
              className="px-1.5 h-7 rounded border text-[9px] font-mono font-bold tracking-tight transition-colors bg-neutral-950 border-neutral-800 text-neutral-500 hover:text-neutral-300 cursor-pointer"
            >
              CLIP
            </button>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-neutral-400 xl:hidden">{statusMessage}</p>
    </header>
  );
};