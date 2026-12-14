import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';

interface TimelineScrollBarProps {
  totalBars: number;
  pixelsPerBeat: number;
  scrollLeft: number;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  autoFollow?: boolean;
  onAutoFollowChange?: (next: boolean) => void;
}

export const TimelineScrollBar: React.FC<TimelineScrollBarProps> = ({
  totalBars,
  pixelsPerBeat,
  scrollLeft,
  onScrollLeftChange,
  autoFollow,
  onAutoFollowChange,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startClientX: number;
    originScrollLeft: number;
  } | null>(null);

  const [trackWidth, setTrackWidth] = useState<number>(600);

  const totalBeats = Math.max(4, totalBars * 4);
  const contentWidth = totalBeats * pixelsPerBeat;
  const visibleWidth = Math.max(240, trackWidth);
  const maxScroll = Math.max(0, contentWidth - visibleWidth * 0.5);
  const clampedScroll = Math.max(0, Math.min(maxScroll, scrollLeft));

  const thumbWidth =
    contentWidth <= visibleWidth
      ? trackWidth
      : Math.max(36, Math.min(trackWidth, (visibleWidth / contentWidth) * trackWidth));
  const thumbMaxX = Math.max(0, trackWidth - thumbWidth);
  const thumbLeft = maxScroll > 0 ? (clampedScroll / maxScroll) * thumbMaxX : 0;

  const startBar = Math.floor(clampedScroll / pixelsPerBeat / 4) + 1;
  const endBar = Math.min(
    totalBars,
    Math.ceil((clampedScroll + visibleWidth) / pixelsPerBeat / 4)
  );

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setTrackWidth(Math.max(120, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 再生バー位置をミニマップ上にリアルタイム表示
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const marker = playheadRef.current;
      if (marker) {
        const beat = audioEngine.getCurrentBeat();
        const ratio = Math.max(0, Math.min(1, beat / totalBeats));
        marker.style.left = `${ratio * 100}%`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [totalBeats]);

  const scrollTo = (next: number) => {
    onScrollLeftChange(Math.max(0, Math.min(maxScroll, next)));
  };

  const handleJumpToPlayhead = () => {
    const beat = audioEngine.getCurrentBeat();
    const target = beat * pixelsPerBeat - visibleWidth * 0.3;
    scrollTo(target);
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;

    // つまみ上ならドラッグ移動、空き領域ならその位置へジャンプしてそのままドラッグ
    const isOnThumb = clickX >= thumbLeft && clickX <= thumbLeft + thumbWidth;
    let originScroll = clampedScroll;
    if (!isOnThumb && thumbMaxX > 0) {
      const targetThumbX = Math.max(0, Math.min(thumbMaxX, clickX - thumbWidth / 2));
      originScroll = (targetThumbX / thumbMaxX) * maxScroll;
      scrollTo(originScroll);
    }

    dragRef.current = {
      startClientX: e.clientX,
      originScrollLeft: originScroll,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || thumbMaxX <= 0) return;
    const dx = e.clientX - drag.startClientX;
    const deltaScroll = (dx / thumbMaxX) * maxScroll;
    scrollTo(drag.originScrollLeft + deltaScroll);
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  };

  // 目盛り用小節リスト（8小節または16小節ごと）
  const tickStep = totalBars > 96 ? 16 : 8;
  const barTicks: number[] = [];
  for (let b = 0; b < totalBars; b += tickStep) {
    barTicks.push(b);
  }

  return (
    <div className="sticky top-0 z-30 bg-neutral-900/95 backdrop-blur border border-neutral-800 rounded-xl px-3 py-1.5 flex items-center gap-2 text-xs shadow-lg select-none">
      {/* 左側ナビゲーションボタン群 */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => scrollTo(0)}
          className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px] font-bold text-neutral-100"
          title="全パネルを1小節目（先頭）に戻す"
        >
          |◀ 1小節
        </button>
        <button
          type="button"
          onClick={() => scrollTo(clampedScroll - 16 * pixelsPerBeat)}
          className="px-1.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px] text-neutral-200"
          title="4小節左へ移動"
        >
          ◀ -4
        </button>
        <button
          type="button"
          onClick={() => scrollTo(clampedScroll + 16 * pixelsPerBeat)}
          className="px-1.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px] text-neutral-200"
          title="4小節右へ移動"
        >
          +4 ▶
        </button>
        <button
          type="button"
          onClick={handleJumpToPlayhead}
          className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 border border-red-500/40 text-[11px] text-red-300 font-semibold"
          title="現在の再生バーの位置へ移動"
        >
          ◎ 再生位置
        </button>

        {onAutoFollowChange && (
          <button
            type="button"
            onClick={() => onAutoFollowChange(!autoFollow)}
            className={`px-2 py-1 rounded border text-[11px] font-bold transition-colors ${
              autoFollow
                ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                : 'bg-neutral-800 border-neutral-700 text-neutral-400'
            }`}
            title="再生中に画面が自動で先へ進む機能のON/OFF"
          >
            追従 {autoFollow ? 'ON' : 'OFF'}
          </button>
        )}
      </div>

      {/* 中央：ドラッグ＆クリックで移動できる横スクロールバー */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerUp}
        className="relative flex-1 h-7 bg-neutral-950 border border-neutral-800 rounded-md overflow-hidden cursor-pointer"
        style={{ touchAction: 'none' }}
      >
        {/* 小節メモリ */}
        {barTicks.map((bar) => (
          <div
            key={bar}
            style={{ left: `${(bar / totalBars) * 100}%` }}
            className="pointer-events-none absolute top-0 bottom-0 border-l border-neutral-800/90 pl-1 text-[9px] font-mono text-neutral-500 leading-none pt-0.5"
          >
            {bar + 1}
          </div>
        ))}

        {/* つまみ（現在の表示範囲） */}
        <div
          style={{
            left: thumbLeft,
            width: thumbWidth,
          }}
          className="absolute top-1 bottom-1 rounded bg-sky-500/35 hover:bg-sky-400/50 border border-sky-400/80 cursor-grab active:cursor-grabbing transition-colors"
        />

        {/* 赤い再生バー位置 */}
        <div
          ref={playheadRef}
          className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-red-500"
        />
      </div>

      {/* 右側：表示中の小節表示 */}
      <div className="shrink-0 font-mono text-[11px] text-neutral-400 w-28 text-right">
        Bar {startBar}-{endBar} / {totalBars}
      </div>
    </div>
  );
};