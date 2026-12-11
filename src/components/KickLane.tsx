import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveKickSlots, useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import { TIMELINE_HEADER_WIDTH } from './TimelineCanvas';
import type { KickStep } from '../types/project';

interface KickLaneProps {
  pixelsPerBeat: number;
  scrollLeft: number;
  fileNames: Record<string, string>;
  onScrollLeftChange: (nextScrollLeft: number) => void;
  onZoomChange: (nextPixelsPerBeat: number, anchorX?: number) => void;
  onUploadKickSlot: (slotId: string, e: React.ChangeEvent<HTMLInputElement>) => void;
  onUploadPunch: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onStatusMessage: (msg: string) => void;
}

interface KickClipboard {
  bars: 4 | 8;
  relativeSteps: KickStep[];
}

type KickEditMode = 'pitch' | 'velocity' | 'slot';

const beatKey = (beat: number) => Math.round(beat * 1000);

export const KickLane: React.FC<KickLaneProps> = ({
  pixelsPerBeat,
  scrollLeft,
  fileNames,
  onScrollLeftChange,
  onZoomChange,
  onUploadKickSlot,
  onUploadPunch,
  onStatusMessage,
}) => {
  const project = useProjectStore((s) => s.project);
  const setKickFile = useProjectStore((s) => s.setKickFile);
  const setKickSlotFile = useProjectStore((s) => s.setKickSlotFile);
  const updateKickSlot = useProjectStore((s) => s.updateKickSlot);
  const updateKickTrack = useProjectStore((s) => s.updateKickTrack);
  const toggleKickStep = useProjectStore((s) => s.toggleKickStep);
  const setKickStepPitch = useProjectStore((s) => s.setKickStepPitch);
  const setKickStepVelocity = useProjectStore((s) => s.setKickStepVelocity);
  const setKickStepSlot = useProjectStore((s) => s.setKickStepSlot);
  const setKickSlotInRange = useProjectStore((s) => s.setKickSlotInRange);
  const insertKickRoll = useProjectStore((s) => s.insertKickRoll);
  const setKickSteps = useProjectStore((s) => s.setKickSteps);
  const pasteKickPattern = useProjectStore((s) => s.pasteKickPattern);

  const [activeSlotId, setActiveSlotId] = useState<string>('A');
  const [editMode, setEditMode] = useState<KickEditMode>('pitch');
  const [stepResolution, setStepResolution] = useState<1 | 0.5 | 0.25>(1);
  const [viewportWidth, setViewportWidth] = useState<number>(800);
  const [clipboard, setClipboard] = useState<KickClipboard | null>(null);
  const [editingBeat, setEditingBeat] = useState<number | null>(null);

  // ロール生成パラメータ
  const [rollBeats, setRollBeats] = useState<1 | 2 | 4>(2);
  const [rollDivision, setRollDivision] = useState<8 | 16 | 32>(16);
  const [rollPitchRise, setRollPitchRise] = useState<number>(0);
  const [rollCrescendo, setRollCrescendo] = useState<boolean>(true);

  const gridViewportRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const scrollBarRef = useRef<HTMLDivElement | null>(null);
  const cellDragRef = useRef<{
    beat: number;
    mode: KickEditMode;
    startY: number;
    originPitch: number;
    originVelocity: number;
    moved: boolean;
  } | null>(null);
  const isSlotPaintingRef = useRef(false);

  const slots = useMemo(
    () => resolveKickSlots(project.kickTrack),
    [project.kickTrack]
  );
  const slotById = useMemo(
    () => new Map(slots.map((s) => [s.id, s])),
    [slots]
  );
  const activeSlot = slotById.get(activeSlotId) ?? slots[0];

  const totalBeats = project.totalBars * 4;
  const totalContentWidth = Math.max(viewportWidth, Math.ceil(totalBeats * pixelsPerBeat));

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

  useEffect(() => {
    const onWinUp = () => {
      isSlotPaintingRef.current = false;
    };
    window.addEventListener('pointerup', onWinUp);
    return () => window.removeEventListener('pointerup', onWinUp);
  }, []);

  useEffect(() => {
    if (scrollBarRef.current && Math.abs(scrollBarRef.current.scrollLeft - scrollLeft) > 1) {
      scrollBarRef.current.scrollLeft = scrollLeft;
    }
  }, [scrollLeft]);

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

  // 1000倍整数キーで32分音符(0.125)も含め完全管理
  const stepMap = useMemo(() => {
    const map = new Map<number, KickStep>();
    for (const s of project.kickTrack.steps) {
      map.set(beatKey(s.beat), s);
    }
    return map;
  }, [project.kickTrack.steps]);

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
      list.push(Math.round(i * stepResolution * 1000) / 1000);
    }
    return list;
  }, [scrollLeft, viewportWidth, pixelsPerBeat, stepResolution, totalBeats]);

  // 各セル内に隠れている細かいステップ（例：1拍表示時の裏打ちや32分ロール）の件数
  const subStepCountByCell = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of project.kickTrack.steps) {
      const cellIdx = Math.floor((s.beat + 0.0001) / stepResolution);
      const cellStart = Math.round(cellIdx * stepResolution * 1000) / 1000;
      if (Math.abs(s.beat - cellStart) >= 0.001) {
        const k = beatKey(cellStart);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    return counts;
  }, [project.kickTrack.steps, stepResolution]);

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
      slotId: activeSlotId,
    }));
    if (startBar === 0 && project.kickTrack.steps.length <= 16) {
      setKickSteps(relSteps);
    } else {
      pasteKickPattern(startBar * 4, 16, relSteps);
    }
    onStatusMessage(
      `Bar ${startBar + 1} から定番4小節ピッチパターン（${activeSlot.label}）を適用しました。`
    );
  };

  const handleApplySlotToCurrent4Bars = () => {
    const startBar = Math.floor(audioEngine.getCurrentBeat() / 4);
    const startBeat = startBar * 4;
    setKickSlotInRange(startBeat, startBeat + 16, activeSlotId);
    onStatusMessage(
      `Bar ${startBar + 1}〜${startBar + 4} の既存ステップを ${activeSlot.label} へ一括変更しました。`
    );
  };

  const handleGenerateRoll = () => {
    const rawBeat = audioEngine.getCurrentBeat();
    const startBeat = Math.floor(rawBeat * 4) / 4;
    insertKickRoll({
      startBeat,
      durationBeats: rollBeats,
      division: rollDivision,
      slotId: activeSlotId,
      pitchRiseSemitones: rollPitchRise,
      crescendo: rollCrescendo,
    });
    if (rollDivision >= 16 && stepResolution > 0.25) {
      setStepResolution(0.25);
    }
    onStatusMessage(
      `拍 ${startBeat.toFixed(2)} から ${rollBeats}拍の${rollDivision}分キックロール（${activeSlot.label}）を生成しました。`
    );
  };

  // セル操作（モードに応じて Pitch / Velocity / Slot切替）
  const handleCellPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: number,
    step: KickStep | undefined
  ) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    e.preventDefault();

    if (editMode === 'slot') {
      isSlotPaintingRef.current = true;
      if (!step) {
        toggleKickStep(beat, activeSlotId);
      } else {
        setKickStepSlot(beat, activeSlotId);
      }
      return;
    }

    if (!step) {
      toggleKickStep(beat, activeSlotId);
      cellDragRef.current = {
        beat,
        mode: editMode,
        startY: e.clientY,
        originPitch: 0,
        originVelocity: 1.0,
        moved: true,
      };
    } else {
      cellDragRef.current = {
        beat,
        mode: editMode,
        startY: e.clientY,
        originPitch: step.semitoneOffset,
        originVelocity: step.velocity,
        moved: false,
      };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCellPointerEnter = (beat: number, step: KickStep | undefined) => {
    if (editMode === 'slot' && isSlotPaintingRef.current && step) {
      setKickStepSlot(beat, activeSlotId);
    }
  };

  const handleCellPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cellDragRef.current;
    if (!drag) return;
    const dy = drag.startY - e.clientY;
    if (Math.abs(dy) >= 4) {
      drag.moved = true;
      if (drag.mode === 'velocity') {
        const nextVel = Math.max(
          0.1,
          Math.min(1.0, drag.originVelocity + dy / 85)
        );
        setKickStepVelocity(drag.beat, nextVel);
      } else {
        const nextPitch = Math.max(
          -12,
          Math.min(12, drag.originPitch + Math.round(dy / 7))
        );
        setKickStepPitch(drag.beat, nextPitch);
      }
    }
  };

  const handleCellPointerUp = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: number
  ) => {
    const drag = cellDragRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    cellDragRef.current = null;

    if (!drag.moved) {
      toggleKickStep(beat, activeSlotId);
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

    const delta =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (delta !== 0) {
      e.preventDefault();
      onScrollLeftChange(scrollLeft + delta);
    }
  };

  const cellWidth = pixelsPerBeat * stepResolution;

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
      {/* 1段目：複数キックスロット管理バー（Kick A / B / C / D + パンチWAV） */}
      <div className="px-3 py-2 border-b border-neutral-800 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-amber-400">Frenchcore Kick Lane</span>
            <span className="text-[10px] text-neutral-500">
              ドロップ展開に合わせて最大4種類のキックWAVを切替可能
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <label className="px-2 py-0.5 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded cursor-pointer text-[11px]">
              + パンチWAV(共通・任意)
              <input
                type="file"
                accept="audio/*"
                onChange={onUploadPunch}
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
        </div>

        {/* Kick A〜D スロットカード */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {slots.map((slot) => {
            const isSelected = slot.id === activeSlotId;
            const fileName = slot.fileId ? fileNames[slot.fileId] ?? 'Loaded' : null;
            return (
              <div
                key={slot.id}
                onClick={() => setActiveSlotId(slot.id)}
                style={{
                  borderColor: isSelected ? slot.color : undefined,
                  backgroundColor: isSelected ? `${slot.color}18` : undefined,
                }}
                className={`rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors space-y-1 ${
                  isSelected
                    ? 'shadow-sm'
                    : 'bg-neutral-950/70 border-neutral-800 hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: slot.color }}
                    />
                    <span className="font-bold text-[11px] text-neutral-100">
                      {slot.label}
                    </span>
                    {isSelected && (
                      <span className="text-[9px] font-mono px-1 rounded bg-neutral-900 text-neutral-300 border border-neutral-700">
                        選択中
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className="px-1.5 py-0.5 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded cursor-pointer text-[10px] font-semibold"
                    >
                      {fileName ? '変更' : '+WAV'}
                      <input
                        type="file"
                        accept="audio/*"
                        onChange={(e) => onUploadKickSlot(slot.id, e)}
                        className="hidden"
                      />
                    </label>
                    {fileName && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setKickSlotFile(slot.id, null);
                        }}
                        title="このスロットのWAVを解除"
                        className="px-1 py-0.5 text-[10px] text-neutral-500 hover:text-red-400"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-mono text-neutral-400 truncate max-w-[120px]">
                    {fileName ?? '未読込'}
                  </span>
                  <label
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center gap-1 shrink-0"
                    title="このキックWAVの個別音量補正"
                  >
                    <span className="text-neutral-500">Vol</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={slot.gain}
                      onChange={(e) =>
                        updateKickSlot(slot.id, { gain: Number(e.target.value) })
                      }
                      className="w-14 accent-amber-400"
                    />
                    <span className="font-mono text-neutral-300 w-7 text-right">
                      {Math.round(slot.gain * 100)}%
                    </span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2段目：編集モード・グリッド解像度・ロール生成・コピー＆ペースト */}
      <div className="px-3 py-1.5 border-b border-neutral-800 bg-neutral-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* 編集モード切替 */}
          <div className="flex items-center bg-neutral-900 border border-neutral-800 rounded p-0.5">
            <span className="text-[10px] text-neutral-500 px-1.5">編集</span>
            {(
              [
                { id: 'pitch', label: 'Pitch' },
                { id: 'velocity', label: '音量(Vol)' },
                { id: 'slot', label: 'Kick切替' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => setEditMode(m.id)}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                  editMode === m.id
                    ? 'bg-amber-500 text-neutral-950 font-bold'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* グリッド解像度（1拍 / 1/2拍 / 1/4拍） */}
          <div className="flex items-center bg-neutral-900 border border-neutral-800 rounded p-0.5">
            <span className="text-[10px] text-neutral-500 px-1.5">拍</span>
            {(
              [
                { val: 1, label: '1拍' },
                { val: 0.5, label: '1/2' },
                { val: 0.25, label: '1/4' },
              ] as const
            ).map((r) => (
              <button
                key={r.val}
                onClick={() => setStepResolution(r.val)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                  stepResolution === r.val
                    ? 'bg-amber-500 text-neutral-950 font-bold'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {/* キックロール自動生成 */}
          <div className="flex flex-wrap items-center gap-1 bg-neutral-900 border border-neutral-800 rounded px-1.5 py-0.5 text-[10px]">
            <span className="text-amber-300 font-bold">Roll</span>
            <select
              value={rollBeats}
              onChange={(e) => setRollBeats(Number(e.target.value) as 1 | 2 | 4)}
              className="bg-neutral-950 border border-neutral-700 rounded px-1 py-0.5 text-neutral-200 font-mono"
              title="ロールの長さ"
            >
              <option value={1}>1拍</option>
              <option value={2}>2拍</option>
              <option value={4}>4拍</option>
            </select>
            <select
              value={rollDivision}
              onChange={(e) => setRollDivision(Number(e.target.value) as 8 | 16 | 32)}
              className="bg-neutral-950 border border-neutral-700 rounded px-1 py-0.5 text-neutral-200 font-mono"
              title="ロールの連打密度"
            >
              <option value={8}>8分</option>
              <option value={16}>16分</option>
              <option value={32}>32分</option>
            </select>
            <select
              value={rollPitchRise}
              onChange={(e) => setRollPitchRise(Number(e.target.value))}
              className="bg-neutral-950 border border-neutral-700 rounded px-1 py-0.5 text-neutral-200 font-mono"
              title="ロール中のピッチ上昇幅"
            >
              <option value={0}>Pitch固定</option>
              <option value={6}>+6st上昇</option>
              <option value={12}>+12st上昇</option>
            </select>
            <label className="flex items-center gap-0.5 px-1 text-neutral-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rollCrescendo}
                onChange={(e) => setRollCrescendo(e.target.checked)}
                className="accent-amber-400"
              />
              <span>音量↑</span>
            </label>
            <button
              onClick={handleGenerateRoll}
              className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-neutral-950 font-bold"
              title="再生ヘッド位置からキックロールを自動生成"
            >
              生成
            </button>
          </div>
        </div>

        {/* 右側：一括適用＆パターンコピペ */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={handleApplySlotToCurrent4Bars}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[10px]"
            title={`再生ヘッドがある4小節のキックをすべて ${activeSlot.label} に変更`}
          >
            4小節を{activeSlot.label}に
          </button>
          <button
            onClick={() => handleCopyBars(4)}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[10px]"
          >
            4小節コピー
          </button>
          <button
            onClick={() => handleCopyBars(8)}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[10px]"
          >
            8小節コピー
          </button>
          <button
            onClick={handlePastePattern}
            disabled={!clipboard}
            className="px-2 py-1 bg-amber-600/20 hover:bg-amber-600/35 disabled:opacity-40 text-amber-300 border border-amber-700/70 rounded text-[10px] font-semibold"
          >
            ペースト{clipboard ? ` (${clipboard.bars}小節)` : ''}
          </button>
          <button
            onClick={applySamplePitchPattern}
            className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded text-[10px]"
          >
            定番4小節
          </button>
        </div>
      </div>

      {/* 本体：左トラックコントロール ＋ 右タイムライン連動ステップグリッド */}
      <div className="flex select-none">
        <div
          style={{ width: TIMELINE_HEADER_WIDTH }}
          className="shrink-0 bg-neutral-900 border-r border-neutral-800 px-2.5 py-2 flex flex-col justify-between h-[116px]"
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
            {editMode === 'pitch'
              ? 'クリック: ON/OFF ・ 上下ドラッグ: 半音(-12〜+12)'
              : editMode === 'velocity'
                ? '上下ドラッグ: ステップ個別音量(10〜100%)'
                : `クリック/なぞり: ${activeSlot.label} へ切替`}
          </p>
        </div>

        {/* 右カラム：タイムライン同期グリッド */}
        <div
          ref={gridViewportRef}
          onWheel={handleWheel}
          className="relative flex-1 h-[116px] overflow-hidden bg-neutral-950"
        >
          {project.loopEnabled && project.loopEndBeat > project.loopStartBeat && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 bg-pink-500/[0.06]"
              style={{
                left: project.loopStartBeat * pixelsPerBeat - scrollLeft,
                width: (project.loopEndBeat - project.loopStartBeat) * pixelsPerBeat,
              }}
            />
          )}

          {visibleBeats.map((beat) => {
            const x = beat * pixelsPerBeat - scrollLeft;
            const k = beatKey(beat);
            const step = stepMap.get(k);
            const hiddenSubCount = subStepCountByCell.get(k) ?? 0;
            const isBarHead = Math.abs(beat % 4) < 0.001;
            const pitch = step?.semitoneOffset ?? 0;
            const velocity = step?.velocity ?? 1.0;
            const stepSlot = slotById.get(step?.slotId ?? 'A') ?? slots[0];

            const pitchBarPct = Math.round(((pitch + 12) / 24) * 78 + 14);
            const velBarPct = Math.round(velocity * 100);
            const isEditing =
              editingBeat !== null && Math.abs(editingBeat - beat) < 0.001;
            const compact = cellWidth < 26;

            return (
              <div
                key={beat}
                onPointerDown={(e) => handleCellPointerDown(e, beat, step)}
                onPointerEnter={() => handleCellPointerEnter(beat, step)}
                onPointerMove={handleCellPointerMove}
                onPointerUp={(e) => handleCellPointerUp(e, beat)}
                onPointerCancel={(e) => handleCellPointerUp(e, beat)}
                style={{
                  left: x,
                  width: Math.max(9, cellWidth - 2),
                  touchAction: 'none',
                  borderColor: step ? `${stepSlot.color}cc` : undefined,
                  backgroundColor: step ? `${stepSlot.color}20` : undefined,
                }}
                className={`absolute top-1.5 bottom-1.5 rounded border flex flex-col justify-between p-0.5 transition-colors ${
                  step
                    ? editMode === 'slot'
                      ? 'cursor-pointer'
                      : 'cursor-ns-resize'
                    : isBarHead
                      ? 'bg-neutral-900/90 border-neutral-700/80 hover:border-neutral-500 cursor-pointer'
                      : 'bg-neutral-900/45 border-neutral-800/80 hover:border-neutral-600 cursor-pointer'
                }`}
              >
                {/* 上部：拍番号・スロットID・隠しロール件数 */}
                <div className="flex items-center justify-between gap-0.5 px-0.5">
                  <span
                    className={`text-[9px] font-mono leading-none ${
                      isBarHead ? 'text-neutral-300 font-bold' : 'text-neutral-600'
                    }`}
                  >
                    {isBarHead
                      ? `${Math.floor(beat / 4) + 1}`
                      : Number.isInteger(beat)
                        ? `.${(beat % 4) + 1}`
                        : compact
                          ? ''
                          : '+'}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {hiddenSubCount > 0 && (
                      <span
                        title={`このセル内に細かいロール音が${hiddenSubCount}個あります`}
                        className="text-[8px] font-mono font-bold px-0.5 rounded bg-amber-500/30 text-amber-200 leading-tight"
                      >
                        +{hiddenSubCount}
                      </span>
                    )}
                    {step && !compact && (
                      <span
                        style={{ color: stepSlot.color }}
                        className="text-[9px] font-mono font-black leading-none"
                      >
                        {stepSlot.id}
                      </span>
                    )}
                  </div>
                </div>

                {/* 中央：ピッチバー or 音量バー */}
                <div className="flex-1 flex items-end my-0.5 px-0.5 gap-0.5">
                  {step && (
                    <>
                      <div
                        style={{
                          height: `${editMode === 'velocity' ? velBarPct : pitchBarPct}%`,
                          backgroundColor:
                            editMode === 'velocity'
                              ? '#34d399'
                              : stepSlot.color,
                          opacity:
                            editMode === 'velocity'
                              ? 0.9
                              : 0.35 + velocity * 0.65,
                        }}
                        className="w-full rounded-sm transition-all"
                      />
                    </>
                  )}
                </div>

                {/* 下部：数値表示（Pitchモード＝半音 / Volモード＝% / Slotモード＝スロット文字） */}
                <div className="h-5 flex items-center justify-center">
                  {step ? (
                    editMode === 'pitch' && isEditing ? (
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
                    ) : editMode === 'velocity' ? (
                      <span className="w-full h-5 flex items-center justify-center text-[9px] font-mono font-bold rounded bg-neutral-950/80 text-emerald-300 border border-neutral-800">
                        {compact ? Math.round(velocity * 10) : `${velBarPct}%`}
                      </span>
                    ) : editMode === 'slot' ? (
                      <span
                        style={{ color: stepSlot.color }}
                        className="w-full h-5 flex items-center justify-center text-[10px] font-mono font-black rounded bg-neutral-950/80 border border-neutral-800"
                      >
                        {stepSlot.id}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingBeat(beat);
                        }}
                        title={`半音: ${pitch} / 音量: ${velBarPct}% / ${stepSlot.label}（クリックで半音入力）`}
                        className="w-full h-5 text-[9px] font-mono font-bold rounded bg-neutral-950/80 hover:bg-neutral-900 text-amber-300 border border-neutral-800"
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

          <div
            ref={playheadRef}
            className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-red-500 z-10"
            style={{ opacity: 0 }}
          />
        </div>
      </div>

      {/* 共通横スクロールバー */}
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