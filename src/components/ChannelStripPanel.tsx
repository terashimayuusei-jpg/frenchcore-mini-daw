import React, { useState } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { audioEngine } from '../audio/AudioEngine';
import { resolveTrackMix, type TrackMixSettings } from '../types/project';

export interface MixerTrackDescriptor {
  key: string;
  label: string;
  accentColor: string;
}

interface ChannelStripPanelProps {
  tracks: MixerTrackDescriptor[];
}

const LOW_CUT_PRESETS = [
  { label: 'OFF', hz: 20 },
  { label: '100', hz: 100 },
  { label: '180', hz: 180 },
] as const;

function formatPan(pan: number): string {
  if (Math.abs(pan) < 0.02) return 'C';
  const pct = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${pct}` : `R${pct}`;
}

function formatDb(db: number): string {
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

export const ChannelStripPanel: React.FC<ChannelStripPanelProps> = ({ tracks }) => {
  const trackMix = useProjectStore((s) => s.project.trackMix);
  const updateTrackMix = useProjectStore((s) => s.updateTrackMix);
  const resetTrackMix = useProjectStore((s) => s.resetTrackMix);

  const [collapsed, setCollapsed] = useState(false);

  const handleChange = (
    trackKey: string,
    patch: Partial<TrackMixSettings>
  ) => {
    const current = resolveTrackMix(trackMix?.[trackKey]);
    const merged = resolveTrackMix({ ...current, ...patch });
    updateTrackMix(trackKey, merged);
    audioEngine.updateTrackMix(trackKey, merged);
  };

  const handleReset = (trackKey: string) => {
    const def = resolveTrackMix();
    resetTrackMix(trackKey);
    audioEngine.updateTrackMix(trackKey, def);
  };

  return (
    <section className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden text-xs select-none">
      {/* ヘッダー */}
      <div className="px-3 py-1.5 border-b border-neutral-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-bold text-neutral-200">
            Track EQ (Low Cut / Tone) &amp; Pan
          </span>
          <span className="text-[10px] text-neutral-500">
            スライダーをダブルクリックで初期値リセット
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[10px]"
        >
          {collapsed ? '開く' : '折りたたむ'}
        </button>
      </div>

      {/* トラック別ストリップ一覧 */}
      {!collapsed && (
        <div className="p-2.5 flex gap-2 overflow-x-auto bg-neutral-950/60">
          {tracks.map((track) => {
            const mix = resolveTrackMix(trackMix?.[track.key]);
            const lowCutOn = !mix.eqBypass && mix.lowCutHz > 20;

            return (
              <div
                key={track.key}
                className="w-44 shrink-0 rounded-lg bg-neutral-900 border border-neutral-800 p-2.5 flex flex-col gap-2"
              >
                {/* トラック名 & バイパス/リセット */}
                <div className="flex items-center justify-between gap-1 border-b border-neutral-800 pb-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: track.accentColor }}
                    />
                    <span className="font-bold text-neutral-100 truncate">
                      {track.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        handleChange(track.key, { eqBypass: !mix.eqBypass })
                      }
                      title="EQの有効/バイパスを切替"
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        mix.eqBypass
                          ? 'bg-neutral-800 text-neutral-500'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      }`}
                    >
                      EQ
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReset(track.key)}
                      title="EQとPanを初期化"
                      className="px-1 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-400 text-[9px]"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                {/* Low Cut (Highpass) */}
                <div className={mix.eqBypass ? 'opacity-40' : ''}>
                  <div className="flex items-center justify-between text-[10px] mb-1">
                    <span className="text-neutral-400">Low Cut</span>
                    <span
                      className={`font-mono ${
                        lowCutOn ? 'text-amber-300 font-bold' : 'text-neutral-500'
                      }`}
                    >
                      {mix.lowCutHz <= 20 ? 'OFF' : `${Math.round(mix.lowCutHz)} Hz`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={500}
                    step={5}
                    value={mix.lowCutHz}
                    onChange={(e) =>
                      handleChange(track.key, { lowCutHz: Number(e.target.value) })
                    }
                    onDoubleClick={() => handleChange(track.key, { lowCutHz: 20 })}
                    className="w-full accent-amber-400 h-1.5 cursor-pointer"
                  />
                  <div className="mt-1 flex gap-1">
                    {LOW_CUT_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => handleChange(track.key, { lowCutHz: p.hz })}
                        className={`flex-1 py-0.5 rounded text-[9px] font-mono ${
                          Math.round(mix.lowCutHz) === p.hz
                            ? 'bg-amber-500/30 text-amber-200 border border-amber-500/50'
                            : 'bg-neutral-950 text-neutral-400 hover:text-neutral-200 border border-neutral-800'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Low Shelf (120Hz) */}
                <div className={mix.eqBypass ? 'opacity-40' : ''}>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-neutral-400">Low (120Hz)</span>
                    <span className="font-mono text-neutral-300">
                      {formatDb(mix.lowGainDb)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={mix.lowGainDb}
                    onChange={(e) =>
                      handleChange(track.key, { lowGainDb: Number(e.target.value) })
                    }
                    onDoubleClick={() => handleChange(track.key, { lowGainDb: 0 })}
                    className="w-full accent-sky-400 h-1.5 cursor-pointer"
                  />
                </div>

                {/* High Shelf (8kHz) */}
                <div className={mix.eqBypass ? 'opacity-40' : ''}>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-neutral-400">High (8kHz)</span>
                    <span className="font-mono text-neutral-300">
                      {formatDb(mix.highGainDb)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={mix.highGainDb}
                    onChange={(e) =>
                      handleChange(track.key, { highGainDb: Number(e.target.value) })
                    }
                    onDoubleClick={() => handleChange(track.key, { highGainDb: 0 })}
                    className="w-full accent-violet-400 h-1.5 cursor-pointer"
                  />
                </div>

                {/* Pan */}
                <div className="pt-1 border-t border-neutral-800">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-neutral-400">Pan</span>
                    <span className="font-mono text-pink-300 font-bold">
                      {formatPan(mix.pan)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.02}
                    value={mix.pan}
                    onChange={(e) =>
                      handleChange(track.key, { pan: Number(e.target.value) })
                    }
                    onDoubleClick={() => handleChange(track.key, { pan: 0 })}
                    className="w-full accent-pink-400 h-1.5 cursor-pointer"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};