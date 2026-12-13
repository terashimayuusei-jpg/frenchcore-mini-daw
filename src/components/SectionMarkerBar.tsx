import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { SectionMarker } from '../types/project';

interface SectionMarkerBarProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onStatusMessage: (msg: string) => void;
}

const BAR_PRESETS = [32, 64, 96, 128, 160, 192] as const;

const SECTION_PRESETS: readonly { label: string; color: string }[] = [
  { label: 'Intro', color: '#38bdf8' },
  { label: 'Verse', color: '#818cf8' },
  { label: 'Break', color: '#a855f7' },
  { label: 'Build', color: '#f59e0b' },
  { label: 'Drop 1', color: '#f43f5e' },
  { label: 'Drop 2', color: '#ec4899' },
  { label: 'Outro', color: '#14b8a6' },
];

const LANE_HEIGHT = 38;

function formatDuration(totalBars: number, bpm: number): string {
  const totalSec = Math.round(((totalBars * 4) / Math.max(1, bpm)) * 60);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export const SectionMarkerBar: React.FC<SectionMarkerBarProps> = ({
  pixelsPerBeat,
  scrollLeft,
  onScrollLeftChange,
  onZoomChange,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const setTotalBars = useProjectStore((s) => s.setTotalBars);
  const setLoop = useProjectStore((s) => s.setLoop);
  const addSectionMarker = useProjectStore((s) => s.addSectionMarker);
  const updateSectionMarker = useProjectStore((s) => s.updateSectionMarker);
  const removeSectionMarker = useProjectStore((s) => s.removeSectionMarker);

  const markers = useMemo(
    () => [...(project.sectionMarkers ?? [])].sort((a, b) => a.bar - b.bar),
    [project.sectionMarkers]
  );

  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(800);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const playheadCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const selectedMarker = useMemo(
    () => markers.find((m) => m.id === selectedMarkerId) ?? null,
    [markers, selectedMarkerId]
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(200, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 60fps 赤線プレイヘッド
  useEffect(() => {
    const canvas = playheadCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewportWidth * dpr);
    canvas.height = Math.floor(LANE_HEIGHT * dpr);

    let rafId = 0;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewportWidth, LANE_HEIGHT);
      const x = audioEngine.getCurrentBeat() * pixelsPerBeat - scrollLeft;
      if (x >= -4 && x <= viewportWidth + 4) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, LANE_HEIGHT);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportWidth, pixelsPerBeat, scrollLeft]);

  const sectionSpans = useMemo(() => {
    return markers.map((marker, idx) => {
      const nextBar = markers[idx + 1]?.bar ?? project.totalBars;
      return {
        marker,
        startBar: marker.bar,
        endBar: Math.max(marker.bar + 1, nextBar),
      };
    });
  }, [markers, project.totalBars]);

  const handleAddMarkerAtBar = (bar: number, preset?: { label: string; color: string }) => {
    const clampedBar = Math.max(0, Math.min(project.totalBars - 1, Math.round(bar)));
    const fallbackPreset =
      preset ?? SECTION_PRESETS[markers.length % SECTION_PRESETS.length];
    const created: SectionMarker = {
      id: crypto.randomUUID(),
      bar: clampedBar,
      label: fallbackPreset.label,
      color: fallbackPreset.color,
    };
    addSectionMarker(created);
    setSelectedMarkerId(created.id);
    onStatusMessage(
      `${clampedBar + 1} 小節目にセクション「${created.label}」を追加しました。`
    );
  };

  const handleLaneDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const beat = Math.max(0, (x + scrollLeft) / pixelsPerBeat);
    const bar = Math.floor(beat / 4);
    handleAddMarkerAtBar(bar);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = viewportRef.current?.getBoundingClientRect();
      const anchorX = rect ? e.clientX - rect.left : viewportWidth / 2;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      onZoomChange(pixelsPerBeat * factor, anchorX);
      return;
    }
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    onScrollLeftChange(scrollLeft + delta);
  };

  const handleLoopSection = (startBar: number, endBar: number, label: string) => {
    setLoop(true, startBar * 4, endBar * 4);
    onStatusMessage(
      `ループ範囲を「${label}」（${startBar + 1}〜${endBar} 小節）に設定しました。`
    );
  };

  // 小節番号グリッド（表示範囲のみ描画）
  const visibleBars = useMemo(() => {
    const startBar = Math.max(0, Math.floor(scrollLeft / (pixelsPerBeat * 4)));
    const endBar = Math.min(
      project.totalBars,
      Math.ceil((scrollLeft + viewportWidth) / (pixelsPerBeat * 4)) + 1
    );
    const barPx = pixelsPerBeat * 4;
    const step = barPx < 24 ? 4 : barPx < 48 ? 2 : 1;
    const result: number[] = [];
    for (let b = Math.floor(startBar / step) * step; b < endBar; b += step) {
      if (b >= 0 && b < project.totalBars) result.push(b);
    }
    return result;
  }, [scrollLeft, pixelsPerBeat, viewportWidth, project.totalBars]);

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden text-xs select-none">
      {/* 上段：小節数コントロール ＆ クイックマーカー挿入 */}
      <div className="px-3 py-1.5 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-neutral-200">構成 / 小節数</span>

          <div className="flex items-center gap-1 bg-neutral-950 border border-neutral-800 rounded p-0.5">
            {BAR_PRESETS.map((bars) => (
              <button
                key={bars}
                type="button"
                onClick={() => {
                  setTotalBars(bars);
                  onStatusMessage(`曲の長さを ${bars} 小節に変更しました。`);
                }}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                  project.totalBars === bars
                    ? 'bg-sky-500 text-neutral-950 font-bold'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {bars}
              </button>
            ))}
            <input
              type="number"
              min={8}
              max={256}
              step={4}
              value={project.totalBars}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 8) setTotalBars(v);
              }}
              aria-label="任意小節数"
              className="w-12 ml-1 px-1 py-0.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-100 font-mono text-[10px] text-right"
            />
            <span className="text-[10px] text-neutral-500 pr-1">bars</span>
          </div>

          <span className="text-[10px] font-mono text-neutral-400">
            約 {formatDuration(project.totalBars, project.bpm)} (@{project.bpm} BPM)
          </span>
        </div>

        {/* クイック追加ボタン（現在位置の小節に挿入） */}
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-neutral-500">現在位置に挿入:</span>
          {SECTION_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                const currBar = Math.floor(audioEngine.getCurrentBeat() / 4);
                handleAddMarkerAtBar(currBar, p);
              }}
              className="px-1.5 py-0.5 rounded border border-neutral-800 bg-neutral-950 hover:border-neutral-600 text-[10px] text-neutral-200 flex items-center gap-1"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: p.color }}
              />
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 中段：タイムライン同期セクションレーン */}
      <div className="flex">
        <div
          style={{ width: TIMELINE_HEADER_WIDTH, height: LANE_HEIGHT }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 px-2.5 flex items-center justify-between text-[10px]"
        >
          <span className="font-semibold text-neutral-300">Sections</span>
          <span className="text-neutral-500">Wクリックで追加</span>
        </div>

        <div
          ref={viewportRef}
          onDoubleClick={handleLaneDoubleClick}
          onWheel={handleWheel}
          style={{ height: LANE_HEIGHT }}
          className="relative flex-1 min-w-0 overflow-hidden bg-neutral-950 cursor-pointer"
        >
          {/* 小節ガイド目盛り */}
          {visibleBars.map((bar) => {
            const x = bar * 4 * pixelsPerBeat - scrollLeft;
            return (
              <div
                key={bar}
                style={{ left: x }}
                className="pointer-events-none absolute top-0 bottom-0 border-l border-neutral-800/80"
              >
                <span className="pl-1 text-[9px] font-mono text-neutral-600 leading-none">
                  {bar + 1}
                </span>
              </div>
            );
          })}

          {/* セクション帯 */}
          {sectionSpans.map(({ marker, startBar, endBar }) => {
            const x = startBar * 4 * pixelsPerBeat - scrollLeft;
            const w = Math.max(24, (endBar - startBar) * 4 * pixelsPerBeat);
            if (x + w < 0 || x > viewportWidth) return null;
            const isSelected = marker.id === selectedMarkerId;

            return (
              <button
                key={marker.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedMarkerId(marker.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  handleLoopSection(startBar, endBar, marker.label);
                }}
                title={`${marker.label} (${startBar + 1}〜${endBar}小節) / クリックで編集・ダブルクリックで区間ループ`}
                style={{
                  left: x,
                  width: w,
                  backgroundColor: `${marker.color}28`,
                  borderColor: isSelected ? '#ffffff' : marker.color,
                }}
                className="absolute bottom-1 top-3.5 rounded-sm border-l-2 border-t border-r border-b flex items-center px-1.5 overflow-hidden text-left transition-colors hover:brightness-125"
              >
                <span
                  className="text-[10px] font-bold truncate"
                  style={{ color: '#f5f5f5' }}
                >
                  {marker.label}
                </span>
                <span className="ml-1 text-[9px] font-mono text-neutral-400 shrink-0">
                  {endBar - startBar}b
                </span>
              </button>
            );
          })}

          {/* 赤線プレイヘッド */}
          <canvas
            ref={playheadCanvasRef}
            style={{ width: viewportWidth, height: LANE_HEIGHT }}
            className="pointer-events-none absolute inset-0 block"
          />
        </div>
      </div>

      {/* 下段：選択中マーカーの編集バー */}
      {selectedMarker && (
        <div className="px-3 py-1.5 bg-neutral-950 border-t border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-neutral-400">編集中マーカー:</span>
            <input
              type="text"
              value={selectedMarker.label}
              onChange={(e) =>
                updateSectionMarker(selectedMarker.id, { label: e.target.value })
              }
              className="w-28 px-2 py-0.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-100 text-[11px]"
            />

            <label className="flex items-center gap-1 text-[10px] text-neutral-400">
              開始小節
              <input
                type="number"
                min={1}
                max={project.totalBars}
                value={selectedMarker.bar + 1}
                onChange={(e) => {
                  const bar1 = Number(e.target.value);
                  if (Number.isFinite(bar1)) {
                    updateSectionMarker(selectedMarker.id, { bar: bar1 - 1 });
                  }
                }}
                className="w-14 px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-100 font-mono text-right"
              />
            </label>

            <div className="flex items-center gap-1">
              {SECTION_PRESETS.map((p) => (
                <button
                  key={p.color}
                  type="button"
                  onClick={() =>
                    updateSectionMarker(selectedMarker.id, { color: p.color })
                  }
                  style={{ backgroundColor: p.color }}
                  className={`w-4 h-4 rounded-full border ${
                    selectedMarker.color === p.color
                      ? 'border-white scale-110'
                      : 'border-neutral-700 opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {(() => {
              const span = sectionSpans.find(
                (s) => s.marker.id === selectedMarker.id
              );
              if (!span) return null;
              return (
                <button
                  type="button"
                  onClick={() =>
                    handleLoopSection(span.startBar, span.endBar, selectedMarker.label)
                  }
                  className="px-2 py-0.5 rounded bg-pink-600/30 hover:bg-pink-500/40 border border-pink-500/60 text-pink-200 text-[10px] font-bold"
                >
                  この区間をループ ({span.startBar + 1}〜{span.endBar}小節)
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                removeSectionMarker(selectedMarker.id);
                setSelectedMarkerId(null);
              }}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-red-900/70 text-red-300 text-[10px]"
            >
              削除
            </button>
            <button
              type="button"
              onClick={() => setSelectedMarkerId(null)}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[10px]"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </section>
  );
};