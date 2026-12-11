import React, { useEffect, useRef, useState } from 'react';
import type { KickSlot, StemTrack } from '../types/project';

export type DropImportTarget =
  | { kind: 'kick'; slotId: string }
  | { kind: 'punch' }
  | { kind: 'stem'; trackId: string }
  | { kind: 'oneshot' };

interface FileDropOverlayProps {
  kickSlots: KickSlot[];
  stemTracks: StemTrack[];
  onImportAudioFiles: (files: File[], target: DropImportTarget) => void;
  onStatusMessage: (msg: string) => void;
}

function isAudioFile(file: File): boolean {
  if (file.type.startsWith('audio/')) return true;
  return /\.(wav|wave|mp3|flac|ogg|m4a|aiff|aif)$/i.test(file.name);
}

export const FileDropOverlay: React.FC<FileDropOverlayProps> = ({
  kickSlots,
  stemTracks,
  onImportAudioFiles,
  onStatusMessage,
}) => {
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [activeZone, setActiveZone] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
        setActiveZone(null);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      setActiveZone(null);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const extractAudioFiles = (e: React.DragEvent): File[] => {
    const files = Array.from(e.dataTransfer.files ?? []).filter(isAudioFile);
    if (files.length === 0) {
      onStatusMessage('WAV / MP3 などの音声ファイルをドロップしてください。');
    }
    return files;
  };

  const handleZoneDrop = (e: React.DragEvent, target: DropImportTarget) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    setActiveZone(null);

    const files = extractAudioFiles(e);
    if (files.length === 0) return;
    onImportAudioFiles(files, target);
  };

  const handleBackdropDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    setActiveZone(null);

    const files = extractAudioFiles(e);
    if (files.length === 0) return;
    setPendingFiles(files);
  };

  const handleChoosePendingTarget = (target: DropImportTarget) => {
    if (!pendingFiles || pendingFiles.length === 0) return;
    onImportAudioFiles(pendingFiles, target);
    setPendingFiles(null);
  };

  return (
    <>
      {isDraggingFiles && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={handleBackdropDrop}
          className="fixed inset-0 z-50 bg-neutral-950/88 backdrop-blur-sm flex flex-col items-center justify-center p-6"
        >
          <div className="max-w-3xl w-full space-y-5">
            <div className="text-center space-y-1">
              <p className="text-xs font-mono uppercase tracking-widest text-pink-400">
                WAV / MP3 QUICK IMPORT
              </p>
              <h2 className="text-xl font-black text-white">
                読み込み先エリアへドロップしてください
              </h2>
              <p className="text-xs text-neutral-400">
                単音サンプラーは複数ファイルの一括ドロップに対応しています
              </p>
            </div>

            {/* 単音サンプラー（横幅フル） */}
            <div
              onDragEnter={() => setActiveZone('oneshot')}
              onDragOver={(e) => {
                e.preventDefault();
                setActiveZone('oneshot');
              }}
              onDrop={(e) => handleZoneDrop(e, { kind: 'oneshot' })}
              className={`rounded-2xl border-2 border-dashed p-5 text-center transition-all ${
                activeZone === 'oneshot'
                  ? 'border-teal-400 bg-teal-500/25 scale-[1.02]'
                  : 'border-teal-600/70 bg-teal-950/25'
              }`}
            >
              <div className="text-base font-black text-teal-200">
                単音サンプラー (One-Shot) に追加（複数ファイル対応）
              </div>
              <p className="mt-1 text-xs text-neutral-300">
                クラップ・レーザー・シャウト・効果音などを1/4拍グリッドへ自由配置
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* キックA〜D + パンチ */}
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  {kickSlots.map((slot) => {
                    const zoneKey = `kick:${slot.id}`;
                    const isActive = activeZone === zoneKey;
                    return (
                      <div
                        key={slot.id}
                        onDragEnter={() => setActiveZone(zoneKey)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setActiveZone(zoneKey);
                        }}
                        onDrop={(e) =>
                          handleZoneDrop(e, { kind: 'kick', slotId: slot.id })
                        }
                        style={{
                          borderColor: isActive ? slot.color : `${slot.color}88`,
                          backgroundColor: isActive
                            ? `${slot.color}30`
                            : `${slot.color}16`,
                        }}
                        className={`rounded-xl border-2 border-dashed p-4 text-center transition-all ${
                          isActive ? 'scale-[1.03]' : ''
                        }`}
                      >
                        <div className="text-sm font-black text-white">
                          {slot.label}
                        </div>
                        <p className="mt-0.5 text-[11px] text-neutral-300">
                          キックとして読込
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div
                  onDragEnter={() => setActiveZone('punch')}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setActiveZone('punch');
                  }}
                  onDrop={(e) => handleZoneDrop(e, { kind: 'punch' })}
                  className={`rounded-xl border-2 border-dashed p-3 text-center transition-all ${
                    activeZone === 'punch'
                      ? 'border-amber-400 bg-amber-500/20 scale-[1.02]'
                      : 'border-amber-700/60 bg-amber-950/20'
                  }`}
                >
                  <div className="text-xs font-bold text-amber-300">
                    パンチ分離WAVとして読込（任意・ピッチ固定）
                  </div>
                </div>
              </div>

              {/* Stemとして読込 */}
              <div className="space-y-3">
                {stemTracks.map((track) => {
                  const zoneKey = `stem:${track.id}`;
                  const isActive = activeZone === zoneKey;
                  return (
                    <div
                      key={track.id}
                      onDragEnter={() => setActiveZone(zoneKey)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setActiveZone(zoneKey);
                      }}
                      onDrop={(e) =>
                        handleZoneDrop(e, { kind: 'stem', trackId: track.id })
                      }
                      style={{
                        borderColor: isActive ? track.color : `${track.color}88`,
                        backgroundColor: isActive
                          ? `${track.color}30`
                          : `${track.color}14`,
                      }}
                      className={`rounded-2xl border-2 border-dashed p-5 text-center transition-all ${
                        isActive ? 'scale-[1.02]' : ''
                      }`}
                    >
                      <div className="text-base font-black text-white">
                        Stemとして読込：{track.name}
                      </div>
                      <p className="mt-1 text-xs text-neutral-300">
                        現在の再生ヘッド位置にクリップとして配置
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingFiles && pendingFiles.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-neutral-900 border border-neutral-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="space-y-1">
              <p className="text-[11px] font-mono text-pink-400">IMPORT AUDIO</p>
              <h3 className="text-base font-bold text-white truncate">
                {pendingFiles.length === 1
                  ? pendingFiles[0].name
                  : `${pendingFiles[0].name} ほか ${pendingFiles.length - 1}件`}
              </h3>
              <p className="text-xs text-neutral-400">
                読み込み先を選択してください。
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleChoosePendingTarget({ kind: 'oneshot' })}
              className="w-full px-3 py-2.5 text-left rounded-lg bg-teal-600/20 hover:bg-teal-600/35 border border-teal-500/60 text-teal-200 text-xs font-bold"
            >
              単音サンプラー (One-Shot) に追加（{pendingFiles.length}件）
            </button>

            <div className="grid grid-cols-2 gap-2">
              {kickSlots.map((slot) => (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() =>
                    handleChoosePendingTarget({ kind: 'kick', slotId: slot.id })
                  }
                  className="px-3 py-2 text-left rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-100 text-xs font-bold flex items-center gap-2"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: slot.color }}
                  />
                  {slot.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => handleChoosePendingTarget({ kind: 'punch' })}
                className="w-full px-3 py-2 text-left rounded-lg bg-amber-600/15 hover:bg-amber-600/30 border border-amber-500/50 text-amber-200 text-xs font-semibold"
              >
                パンチ分離WAVとして読込（ピッチ固定）
              </button>
              {stemTracks.map((track) => (
                <button
                  key={track.id}
                  type="button"
                  onClick={() =>
                    handleChoosePendingTarget({ kind: 'stem', trackId: track.id })
                  }
                  className="w-full px-3 py-2 text-left rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-100 text-xs font-bold flex items-center gap-2"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: track.color }}
                  />
                  Stemとして読込：{track.name}
                </button>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPendingFiles(null)}
                className="px-3 py-1.5 text-xs bg-neutral-800 hover:bg-neutral-700 rounded border border-neutral-700 text-neutral-300"
              >
                キャンセル
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};