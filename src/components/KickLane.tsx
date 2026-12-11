import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { KickStep } from '../types/project';

interface KickLaneProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  fileNames: Record<string, string>;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onUploadKick: (e: React.ChangeEvent<HTMLInputElement>, isPunch?: boolean) => void;
  onStatusMessage: (msg: string) => void;
}

interface KickClipboard {
  bars: 4 | 8;
  relativeSteps: KickStep[];
}

export const KickLane: React.FC<KickLaneProps> = ({
  pixelsPerBeat,
  scrollLeft,
  fileNames,
  onScrollLeftChange,
  onZoomChange,
  onUploadKick,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const setKickFile = useProjectStore((s) => s.setKickFile);
  const updateKickTrack = useProjectStore((s) => s.updateKickTrack);
  const toggleKickStep = useProjectStore((s) => s.toggleKickStep);
  const setKickStepPitch = useProjectStore((s) => s.setKickStepPitch);
  const setKickSteps = useProjectStore((s) => s.setKickSteps);
  const pasteKickPattern = useProjectStore((s) => s.pasteKickPattern);

  const [stepResolution, setStepResolution] = useState<1 | 0.5>(1);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [clipboard, setClipboard] = useState<KickClipboard | null>(null);
  const [editingBeat, setEditingBeat] = useState<number | null>(null);

  const gridViewportRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const scrollBarRef = useRef<HTMLDivElement | null>(null);
  const pitchDragRef = useRef<{
    beat: number;
    startY: number;
    originPitch: number;
    moved: boolean;
  } | null>(null);

  const totalBeats = project.totalBars * 4;
  const totalContentWidth = Math.max(viewportWidth, Math.ceil(totalBeats * pixelsPerBeat));

  // ビューポート幅監視
  useEffect(() => {
    const el = gridViewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(200, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 下部横スクロールバーとの同期
  useEffect(() => {
    if (scrollBarRef.current && Math.abs(scrollBarRef.current.scrollLeft - scrollLeft) > 1) {
      scrollBarRef.current.scrollLeft = scrollLeft;
    }
  }, [scrollLeft]);

  // 60fps再生ヘッド位置同期（React再描画なし）
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      if (playheadRef.current) {
        const beat = audioEngine.getCurrentBeat();
        const x = beat * pixelsPerBeat - scrollLeft;
        if (x >= -2 && x <= viewportWidth + 2) {
          playheadRef.current.style.opacity = '1';
          playheadRef.current.style.transform = `translateX(${x}px)`;
        } else {
          playheadRef.current.style.opacity = '0';
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [pixelsPerBeat, scrollLeft, viewportWidth]);

  // 高速ルックアップ用マップ（キー = 100倍した整数拍）
  const stepMap = useMemo(() => {
    const map = new Map<number, KickStep>();
    for (const s of project.kickTrack.steps) {
      map.set(Math.round(s.beat * 100), s);
    }
    return map;
  }, [project.kickTrack.steps]);

  // 表示範囲内のセルのみ抽出（仮想化）
  const visibleBeats = useMemo(() => {
    const startIdx = Math.max(
      0,
      Math.floor(scrollLeft / (pixelsPerBeat * stepResolution)) - 1
    );
    const endIdx = Math.min(
      Math.floor(totalBeats / stepResolution) - 1,
      Math.ceil((scrollLeft + viewportWidth) / (pixelsPerBeat * stepResolution)) + 1
    );
    const list: number[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
      list.push(i * stepResolution);
    }
    return list;
  }, [scrollLeft, viewportWidth, pixelsPerBeat, stepResolution, totalBeats]);

  // 4小節・8小節パターンコピー（再生ヘッド位置の小節先頭から）
  const handleCopyBars = (bars: 4 | 8) => {
    const currentBar = Math.floor(audioEngine.getCurrentBeat() / 4);
    const startBeat = currentBar * 4;
    const lengthBeats = bars * 4;
    const relativeSteps = project.kickTrack.steps
      .filter((s) => s.beat >= startBeat - 0.001 && s.beat < startBeat + lengthBeats - 0.001)
      .map((s) => ({
        ...s,
        beat: Math.round((s.beat - startBeat) * 1000) / 1000,
      }));

    setClipboard({ bars, relativeSteps });
    onStatusMessage(
      `Bar ${currentBar + 1}〜${currentBar + bars}（${bars}小節・${relativeSteps.length}音）のキックパターンをコピーしました。`
    );
  };

  // ペースト（再生ヘッド位置の小節先頭へ）
  const handlePastePattern = () => {
    if (!clipboard) return;
    const targetBar = Math.floor(audioEngine.getCurrentBeat() / 4);
    const targetStartBeat = targetBar * 4;
    pasteKickPattern(targetStartBeat, clipboard.bars * 4, clipboard.relativeSteps);
    onStatusMessage(
      `Bar ${targetBar + 1}〜${targetBar + clipboard.bars} に${clipboard.bars}小節パターンを貼り付けました。`
    );
  };

  const applySamplePitchPattern = () => {
    const startBar = Math.floor(audioEngine.getCurrentBeat() / 4);
    const pattern = [0, 0, 0, 0, -4, -4, -4, -4, -2, -2, -2, -2, 0, 0, 3, 2];
    const relSteps: KickStep[] = pattern.map((semitoneOffset, idx) => ({
      beat: idx,
      semitoneOffset,
      velocity: 1.0,
    }));
    if (startBar === 0 && project.kickTrack.steps.length <= 16) {
      setKickSteps(relSteps);
    } else {
      pasteKickPattern(startBar * 4, 16, relSteps);
    }
    onStatusMessage(`Bar ${startBar + 1} から定番4小節ピッチパターンを適用しました。`);
  };

  // セル上のポインター操作（クリックでON/OFF、上下ドラッグでsemitoneOffset変更）
  const handleCellPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: number,
    step: KickStep | undefined
  ) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    e.preventDefault();

    if (!step) {
      toggleKickStep(beat);
      pitchDragRef.current = {
        beat,
        startY: e.clientY,
        originPitch: 0,
        moved: true, // 新規ON直後はpointerUpでOFFに戻さない
      };
    } else {
      pitchDragRef.current = {
        beat,
        startY: e.clientY,
        originPitch: step.semitoneOffset,
        moved: false,
      };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCellPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pitchDragRef.current;
    if (!drag) return;
    const dy = drag.startY - e.clientY;
    if (Math.abs(dy) >= 5) {
      drag.moved = true;
      const nextPitch = Math.max(-12, Math.min(12, drag.originPitch + Math.round(dy / 7)));
      setKickStepPitch(drag.beat, nextPitch);
    }
  };

  const handleCellPointerUp = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: number
  ) => {
    const drag = pitchDragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    pitchDragRef.current = null;

    if (!drag.moved) {
      toggleKickStep(beat);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = gridViewportRef.current?.getBoundingClientRect();
      const anchorX = rect ? e.clientX - rect.left : viewportWidth / 2;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      onZoomChange(pixelsPerBeat * factor, anchorX);
      return;
    }

    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (delta !== 0) {
      e.preventDefault();
      onScrollLeftChange(scrollLeft + delta);
    }
  };

  const cellWidth = pixelsPerBeat * stepResolution;

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 上部バー：キックWAV読込・コピー＆ペースト */}
      <div className="px-3 py-2 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-amber-400">Frenchcore Kick Lane</span>

          <label className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-neutral-950 font-bold rounded cursor-pointer">
            キックWAV読込
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => onUploadKick(e, false)}
              className="hidden"
            />
          </label>
          <span className="font-mono text-[11px] text-neutral-300 max-w-[160px] truncate">
            {project.kickTrack.kickFileId
              ? fileNames[project.kickTrack.kickFileId] ?? 'Loaded'
              : '未読込'}
          </span>

          <label className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded cursor-pointer text-[11px]">
            + パンチWAV(任意)
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => onUploadKick(e, true)}
              className="hidden"
            />
          </label>
          {project.kickTrack.punchFileId && (
            <button
              onClick={() => setKickFile(null, true)}
              className="text-[11px] text-neutral-400 hover:text-red-400 underline"
            >
              パンチ解除 ({fileNames[project.kickTrack.punchFileId] ?? 'Loaded'})
            </button>
          )}
        </div>

        {/* 4/8小節コピー＆ペースト・解像度切替 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center bg-neutral-950 border border-neutral-800 rounded p-0.5">
            <button
              onClick={() => setStepResolution(1)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                stepResolution === 1
                  ? 'bg-amber-500 text-neutral-950 font-bold'
                  : 'text-neutral-400'
              }`}
            >
              1拍
            </button>
            <button
              onClick={() => setStepResolution(0.5)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                stepResolution === 0.5
                  ? 'bg-amber-500 text-neutral-950 font-bold'
                  : 'text-neutral-400'
              }`}
            >
              1/2拍
            </button>
          </div>

          <button
            onClick={() => handleCopyBars(4)}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[11px]"
            title="再生ヘッドがある小節から4小節分をコピー"
          >
            4小節コピー
          </button>
          <button
            onClick={() => handleCopyBars(8)}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[11px]"
            title="再生ヘッドがある小節から8小節分をコピー"
          >
            8小節コピー
          </button>
          <button
            onClick={handlePastePattern}
            disabled={!clipboard}
            className="px-2 py-1 bg-amber-600/20 hover:bg-amber-600/35 disabled:opacity-40 text-amber-300 border border-amber-700/70 rounded text-[11px] font-semibold"
            title="再生ヘッドがある小節の先頭に貼り付け"
          >
            ペースト{clipboard ? ` (${clipboard.bars}小節)` : ''}
          </button>
          <button
            onClick={applySamplePitchPattern}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[11px]"
          >
            定番4小節
          </button>
        </div>
      </div>

      {/* 本体：左トラックコントロール ＋ 右タイムライン連動ステップグリッド */}
      <div className="flex select-none">
        {/* 左カラム（TimelineCanvasと完全同一幅） */}
        <div
          style={{ width: TIMELINE_HEADER_WIDTH }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 px-2.5 py-2 flex flex-col justify-between h-[108px]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-400">Kick Steps</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => updateKickTrack({ muted: !project.kickTrack.muted })}
                className={`w-5 h-5 text-[10px] rounded font-bold ${
                  project.kickTrack.muted
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-800 text-neutral-400'
                }`}
              >
                M
              </button>
              <button
                onClick={() => updateKickTrack({ solo: !project.kickTrack.solo })}
                className={`w-5 h-5 text-[10px] rounded font-bold ${
                  project.kickTrack.solo
                    ? 'bg-yellow-500 text-black'
                    : 'bg-neutral-800 text-neutral-400'
                }`}
              >
                S
              </button>
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-[10px] text-neutral-400">
            <span className="w-6">Vol</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={project.kickTrack.volume}
              onChange={(e) =>
                updateKickTrack({ volume: Number(e.target.value) })
              }
              className="flex-1 accent-amber-400"
            />
            <span className="font-mono w-8 text-right text-neutral-300">
              {Math.round(project.kickTrack.volume * 100)}%
            </span>
          </label>

          <p className="text-[10px] text-neutral-500 leading-tight">
            クリック: ON/OFF ・ 上下ドラッグ / 数値: 半音(-12〜+12)
          </p>
        </div>

        {/* 右カラム：タイムライン同期グリッド */}
        <div
          ref={gridViewportRef}
          onWheel={handleWheel}
          className="relative flex-1 h-[108px] overflow-hidden bg-neutral-950"
        >
          {/* ループ範囲ハイライト */}
          {project.loopEnabled && project.loopEndBeat > project.loopStartBeat && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 bg-pink-500/[0.06]"
              style={{
                left: project.loopStartBeat * pixelsPerBeat - scrollLeft,
                width: (project.loopEndBeat - project.loopStartBeat) * pixelsPerBeat,
              }}
            />
          )}

          {/* 表示範囲セルのウィンドウ描画 */}
          {visibleBeats.map((beat) => {
            const x = beat * pixelsPerBeat - scrollLeft;
            const step = stepMap.get(Math.round(beat * 100));
            const isBarHead = Math.abs(beat % 4) < 0.001;
            const pitch = step?.semitoneOffset ?? 0;
            // 半音(-12..+12)をバーの高さ(15%..100%)へ視覚化
            const pitchBarPct = Math.round(((pitch + 12) / 24) * 78 + 14);
            const isEditing = editingBeat !== null && Math.abs(editingBeat - beat) < 0.001;

            return (
              <div
                key={beat}
                onPointerDown={(e) => handleCellPointerDown(e, beat, step)}
                onPointerMove={handleCellPointerMove}
                onPointerUp={(e) => handleCellPointerUp(e, beat)}
                onPointerCancel={(e) => handleCellPointerUp(e, beat)}
                style={{
                  left: x,
                  width: Math.max(12, cellWidth - 2),
                  touchAction: 'none',
                }}
                className={`absolute top-1.5 bottom-1.5 rounded border flex flex-col justify-between p-1 transition-colors ${
                  step
                    ? 'bg-amber-500/15 border-amber-500/80 cursor-ns-resize'
                    : isBarHead
                      ? 'bg-neutral-900/90 border-neutral-700/80 hover:border-neutral-500 cursor-pointer'
                      : 'bg-neutral-900/45 border-neutral-800/80 hover:border-neutral-600 cursor-pointer'
                }`}
              >
                {/* 上部：小節.拍ラベル */}
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[9px] font-mono leading-none ${
                      isBarHead ? 'text-neutral-300 font-bold' : 'text-neutral-600'
                    }`}
                  >
                    {isBarHead
                      ? `${Math.floor(beat / 4) + 1}`
                      : Number.isInteger(beat)
                        ? `.${(beat % 4) + 1}`
                        : '+'}
                  </span>
                  {step && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  )}
                </div>

                {/* 中央：ピッチバー視覚化 */}
                <div className="flex-1 flex items-end my-1 px-0.5">
                  {step && (
                    <div
                      style={{ height: `${pitchBarPct}%` }}
                      className={`w-full rounded-sm transition-all ${
                        pitch > 0
                          ? 'bg-pink-500/85'
                          : pitch < 0
                            ? 'bg-sky-400/85'
                            : 'bg-amber-400/90'
                      }`}
                    />
                  )}
                </div>

                {/* 下部：半音数値表示＆クリックで直接数値入力 */}
                <div className="h-5 flex items-center justify-center">
                  {step ? (
                    isEditing ? (
                      <input
                        type="number"
                        autoFocus
                        min={-12}
                        max={12}
                        defaultValue={step.semitoneOffset}
                        onBlur={(e) => {
                          setKickStepPitch(beat, Number(e.target.value) || 0);
                          setEditingBeat(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            setKickStepPitch(
                              beat,
                              Number((e.target as HTMLInputElement).value) || 0
                            );
                            setEditingBeat(null);
                          } else if (e.key === 'Escape') {
                            setEditingBeat(null);
                          }
                        }}
                        className="w-full h-5 px-0.5 text-[10px] font-mono text-center bg-neutral-950 border border-amber-400 rounded text-amber-200 outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingBeat(beat);
                        }}
                        title="クリックして半音を数値入力"
                        className="w-full h-5 text-[10px] font-mono font-bold rounded bg-neutral-950/80 hover:bg-neutral-900 text-amber-300 border border-neutral-800"
                      >
                        {pitch > 0 ? `+${pitch}` : pitch}
                      </button>
                    )
                  ) : (
                    <span className="text-[10px] text-neutral-700">-</span>
                  )}
                </div>
              </div>
            );
          })}

          {/* 同期赤線再生ヘッド */}
          <div
            ref={playheadRef}
            className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-red-500 z-10"
            style={{ opacity: 0 }}
          />
        </div>
      </div>

      {/* タイムライン＆キックレーン共通の横スクロールバー */}
      <div className="flex border-t border-neutral-800 bg-neutral-950">
        <div
          style={{ width: TIMELINE_HEADER_WIDTH }}
          className="shrink-0 border-r border-neutral-800 px-2.5 flex items-center text-[10px] font-mono text-neutral-500"
        >
          Total: {project.totalBars} Bars ({totalBeats} Beats)
        </div>
        <div
          ref={scrollBarRef}
          onScroll={(e) => onScrollLeftChange(e.currentTarget.scrollLeft)}
          className="flex-1 overflow-x-auto overflow-y-hidden h-4"
        >
          <div style={{ width: totalContentWidth, height: 1 }} />
        </div>
      </div>
    </section>
  );
};