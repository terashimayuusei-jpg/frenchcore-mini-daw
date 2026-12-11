import { create } from 'zustand';
import { temporal } from 'zundo';
import type {
  AudioClip,
  AutomationPoint,
  BuiltinEvent,
  KickStep,
  MasterSettings,
  RemixProject,
  StemTrack,
  VocalChopStep,
  VocalChopTrack,
  VocalSlice,
} from '../types/project';

const sliceIndexFromId = (id: string): number => {
  const num = Number.parseInt(id.replace(/^S/i, ''), 10);
  return Number.isFinite(num) ? num : 99;
};

const quantizeSixteenthBeat = (beat: number): number =>
  Math.round(beat * 4) / 4;

export const createInitialProject = (): RemixProject => ({
  version: 1,
  name: 'Untitled Frenchcore Remix',
  bpm: 200,
  totalBars: 64,
  loopEnabled: true,
  loopStartBeat: 0,
  loopEndBeat: 16,
  stemTracks: [
    {
      id: 'stem-vocal',
      name: 'Vocal (UVR)',
      color: '#ec4899',
      volume: 1.0,
      muted: false,
      solo: false,
      duckingAmount: 0.75,
      duckingReleaseRatio: 0.6,
      filterType: 'highpass',
      filterEnabled: false,
      filterAutomation: [],
      clips: [],
    },
    {
      id: 'stem-melody',
      name: 'Melody / Inst',
      color: '#38bdf8',
      volume: 0.9,
      muted: false,
      solo: false,
      duckingAmount: 0.85,
      duckingReleaseRatio: 0.65,
      filterType: 'lowpass',
      filterEnabled: false,
      filterAutomation: [],
      clips: [],
    },
  ],
  kickTrack: {
    kickFileId: null,
    punchFileId: null,
    volume: 1.0,
    muted: false,
    solo: false,
    steps: Array.from({ length: 16 }, (_, i) => ({
      beat: i,
      semitoneOffset: 0,
      velocity: 1.0,
    })),
  },
  builtinTrack: {
    volume: 0.85,
    muted: false,
    duckingAmount: 0.7,
    events: [],
  },
  vocalChopTrack: {
    sourceFileId: null,
    volume: 0.9,
    muted: false,
    solo: false,
    duckingAmount: 0.8,
    reverbMix: 0.35,
    highpassHz: 250,
    slices: [],
    steps: [],
  },
  master: {
    volume: 1.0,
    clipperDrive: 1.4,
    limiterThresholdDb: -0.5,
  },
});

interface ProjectStoreState {
  project: RemixProject;
  // プロジェクト全体操作
  setProjectName: (name: string) => void;
  setBpm: (bpm: number) => void;
  setLoop: (enabled: boolean, startBeat?: number, endBeat?: number) => void;
  updateMaster: (patch: Partial<MasterSettings>) => void;
  loadProject: (project: RemixProject) => void;
  resetProject: () => void;
  // Stemトラック・クリップ操作
  updateStemTrack: (trackId: string, patch: Partial<StemTrack>) => void;
  setFilterAutomation: (trackId: string, points: AutomationPoint[]) => void;
  addClip: (trackId: string, clip: AudioClip) => void;
  updateClip: (trackId: string, clipId: string, patch: Partial<AudioClip>) => void;
  removeClip: (trackId: string, clipId: string) => void;
  splitClip: (trackId: string, clipId: string, splitBeat: number) => string | null;
  duplicateClip: (trackId: string, clipId: string) => string | null;
  // Kickトラック操作
  setKickFile: (fileId: string | null, isPunch?: boolean) => void;
  updateKickTrack: (patch: Partial<RemixProject['kickTrack']>) => void;
  toggleKickStep: (beat: number) => void;
  setKickStepPitch: (beat: number, semitoneOffset: number) => void;
  setKickSteps: (steps: KickStep[]) => void;
  pasteKickPattern: (
    targetStartBeat: number,
    patternBeats: number,
    relativeSteps: KickStep[]
  ) => void;
  // Builtin Synth / FX トラック操作 (Phase 3)
  updateBuiltinTrack: (patch: Partial<RemixProject['builtinTrack']>) => void;
  addBuiltinEvent: (event: BuiltinEvent) => void;
  updateBuiltinEvent: (eventId: string, patch: Partial<BuiltinEvent>) => void;
  removeBuiltinEvent: (eventId: string) => void;
  duplicateBuiltinEvent: (eventId: string) => string | null;
  // Vocal Chop トラック操作 (Phase 4)
  updateVocalChopTrack: (patch: Partial<VocalChopTrack>) => void;
  upsertVocalSlice: (slice: VocalSlice) => void;
  updateVocalSlice: (sliceId: string, patch: Partial<VocalSlice>) => void;
  removeVocalSlice: (sliceId: string) => void;
  setVocalSlices: (slices: VocalSlice[]) => void;
  upsertVocalChopStep: (step: VocalChopStep) => void;
  updateVocalChopStep: (beat: number, patch: Partial<VocalChopStep>) => void;
  removeVocalChopStep: (beat: number) => void;
  clearVocalChopStepsInRange: (startBeat: number, endBeat: number) => void;
  pasteVocalChopPattern: (
    targetStartBeat: number,
    patternBeats: number,
    relativeSteps: VocalChopStep[]
  ) => void;
}

export const useProjectStore = create<ProjectStoreState>()(
  temporal(
    (set, get) => ({
      project: createInitialProject(),

      setProjectName: (name) =>
        set((state) => ({
          project: { ...state.project, name },
        })),

      setBpm: (bpm) =>
        set((state) => ({
          project: { ...state.project, bpm: Math.max(60, Math.min(300, bpm)) },
        })),

      setLoop: (enabled, startBeat, endBeat) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          const nextStart = Math.max(
            0,
            Math.min(maxBeats - 4, startBeat ?? state.project.loopStartBeat)
          );
          const nextEnd = Math.max(
            nextStart + 1,
            Math.min(maxBeats, endBeat ?? state.project.loopEndBeat)
          );
          return {
            project: {
              ...state.project,
              loopEnabled: enabled,
              loopStartBeat: nextStart,
              loopEndBeat: nextEnd,
            },
          };
        }),

      updateMaster: (patch) =>
        set((state) => ({
          project: {
            ...state.project,
            master: { ...state.project.master, ...patch },
          },
        })),

      loadProject: (project) => set({ project }),

      resetProject: () => set({ project: createInitialProject() }),

      updateStemTrack: (trackId, patch) =>
        set((state) => ({
          project: {
            ...state.project,
            stemTracks: state.project.stemTracks.map((t) =>
              t.id === trackId ? { ...t, ...patch } : t
            ),
          },
        })),

      setFilterAutomation: (trackId, points) =>
        set((state) => ({
          project: {
            ...state.project,
            stemTracks: state.project.stemTracks.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    filterAutomation: [...points]
                      .map((p) => ({
                        beat: Math.max(0, Math.min(state.project.totalBars * 4, p.beat)),
                        frequency: Math.max(20, Math.min(20000, p.frequency)),
                      }))
                      .sort((a, b) => a.beat - b.beat),
                  }
                : t
            ),
          },
        })),

      addClip: (trackId, clip) =>
        set((state) => ({
          project: {
            ...state.project,
            stemTracks: state.project.stemTracks.map((t) =>
              t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t
            ),
          },
        })),

      updateClip: (trackId, clipId, patch) =>
        set((state) => ({
          project: {
            ...state.project,
            stemTracks: state.project.stemTracks.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    clips: t.clips.map((c) =>
                      c.id === clipId ? { ...c, ...patch } : c
                    ),
                  }
                : t
            ),
          },
        })),

      removeClip: (trackId, clipId) =>
        set((state) => ({
          project: {
            ...state.project,
            stemTracks: state.project.stemTracks.map((t) =>
              t.id === trackId
                ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
                : t
            ),
          },
        })),

      splitClip: (trackId, clipId, splitBeat) => {
        const state = get();
        const track = state.project.stemTracks.find((t) => t.id === trackId);
        const clip = track?.clips.find((c) => c.id === clipId);
        if (!clip) return null;

        const clipEnd = clip.startBeat + clip.durationBeats;
        if (splitBeat <= clip.startBeat + 0.05 || splitBeat >= clipEnd - 0.05) {
          return null;
        }

        const leftDuration = splitBeat - clip.startBeat;
        const rightDuration = clipEnd - splitBeat;
        const secPerBeat = 60 / state.project.bpm;
        const bpmRatio = clip.sourceBpm ? state.project.bpm / clip.sourceBpm : 1.0;
        const pitchRatio = Math.pow(2, clip.pitchSemitones / 12);
        const playbackRate = bpmRatio * pitchRatio;
        const rightOffsetSec = clip.offsetSec + leftDuration * secPerBeat * playbackRate;

        const leftClip: AudioClip = {
          ...clip,
          durationBeats: leftDuration,
        };
        const rightClip: AudioClip = {
          ...clip,
          id: crypto.randomUUID(),
          startBeat: splitBeat,
          offsetSec: rightOffsetSec,
          durationBeats: rightDuration,
        };

        set((curr) => ({
          project: {
            ...curr.project,
            stemTracks: curr.project.stemTracks.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    clips: t.clips.flatMap((c) =>
                      c.id === clipId ? [leftClip, rightClip] : [c]
                    ),
                  }
                : t
            ),
          },
        }));

        return rightClip.id;
      },

      duplicateClip: (trackId, clipId) => {
        const state = get();
        const track = state.project.stemTracks.find((t) => t.id === trackId);
        const clip = track?.clips.find((c) => c.id === clipId);
        if (!clip) return null;

        const maxBeats = state.project.totalBars * 4;
        const nextStart = Math.min(
          maxBeats - 0.25,
          clip.startBeat + clip.durationBeats
        );
        const copy: AudioClip = {
          ...clip,
          id: crypto.randomUUID(),
          startBeat: nextStart,
          durationBeats: Math.min(clip.durationBeats, maxBeats - nextStart),
        };

        set((curr) => ({
          project: {
            ...curr.project,
            stemTracks: curr.project.stemTracks.map((t) =>
              t.id === trackId ? { ...t, clips: [...t.clips, copy] } : t
            ),
          },
        }));

        return copy.id;
      },

      setKickFile: (fileId, isPunch = false) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: {
              ...state.project.kickTrack,
              ...(isPunch ? { punchFileId: fileId } : { kickFileId: fileId }),
            },
          },
        })),

      updateKickTrack: (patch) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: { ...state.project.kickTrack, ...patch },
          },
        })),

      toggleKickStep: (beat) =>
        set((state) => {
          const exists = state.project.kickTrack.steps.some(
            (s) => Math.abs(s.beat - beat) < 0.001
          );
          const steps = exists
            ? state.project.kickTrack.steps.filter(
                (s) => Math.abs(s.beat - beat) >= 0.001
              )
            : [
                ...state.project.kickTrack.steps,
                { beat, semitoneOffset: 0, velocity: 1.0 },
              ].sort((a, b) => a.beat - b.beat);

          return {
            project: {
              ...state.project,
              kickTrack: { ...state.project.kickTrack, steps },
            },
          };
        }),

      setKickStepPitch: (beat, semitoneOffset) =>
        set((state) => {
          const clamped = Math.max(-12, Math.min(12, Math.round(semitoneOffset)));
          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                steps: state.project.kickTrack.steps.map((s) =>
                  Math.abs(s.beat - beat) < 0.001
                    ? { ...s, semitoneOffset: clamped }
                    : s
                ),
              },
            },
          };
        }),

      setKickSteps: (steps) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: {
              ...state.project.kickTrack,
              steps: [...steps].sort((a, b) => a.beat - b.beat),
            },
          },
        })),

      pasteKickPattern: (targetStartBeat, patternBeats, relativeSteps) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          const targetEndBeat = Math.min(maxBeats, targetStartBeat + patternBeats);

          const preserved = state.project.kickTrack.steps.filter(
            (s) => s.beat < targetStartBeat - 0.001 || s.beat >= targetEndBeat - 0.001
          );
          const pasted: KickStep[] = relativeSteps
            .map((s) => ({
              ...s,
              beat: Math.round((targetStartBeat + s.beat) * 1000) / 1000,
            }))
            .filter((s) => s.beat >= 0 && s.beat < maxBeats);

          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                steps: [...preserved, ...pasted].sort((a, b) => a.beat - b.beat),
              },
            },
          };
        }),

      updateBuiltinTrack: (patch) =>
        set((state) => ({
          project: {
            ...state.project,
            builtinTrack: {
              ...state.project.builtinTrack,
              ...patch,
            },
          },
        })),

      addBuiltinEvent: (event) =>
        set((state) => ({
          project: {
            ...state.project,
            builtinTrack: {
              ...state.project.builtinTrack,
              events: [...state.project.builtinTrack.events, event].sort(
                (a, b) => a.startBeat - b.startBeat
              ),
            },
          },
        })),

      updateBuiltinEvent: (eventId, patch) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          return {
            project: {
              ...state.project,
              builtinTrack: {
                ...state.project.builtinTrack,
                events: state.project.builtinTrack.events.map((ev) => {
                  if (ev.id !== eventId) return ev;
                  const nextStart = Math.max(
                    0,
                    Math.min(maxBeats - 0.25, patch.startBeat ?? ev.startBeat)
                  );
                  const nextDur = Math.max(
                    0.25,
                    Math.min(maxBeats - nextStart, patch.durationBeats ?? ev.durationBeats)
                  );
                  return {
                    ...ev,
                    ...patch,
                    startBeat: nextStart,
                    durationBeats: nextDur,
                    volume: Math.max(0, Math.min(1.5, patch.volume ?? ev.volume)),
                    params: patch.params ? { ...ev.params, ...patch.params } : ev.params,
                  };
                }),
              },
            },
          };
        }),

      removeBuiltinEvent: (eventId) =>
        set((state) => ({
          project: {
            ...state.project,
            builtinTrack: {
              ...state.project.builtinTrack,
              events: state.project.builtinTrack.events.filter((ev) => ev.id !== eventId),
            },
          },
        })),

      duplicateBuiltinEvent: (eventId) => {
        const state = get();
        const ev = state.project.builtinTrack.events.find((e) => e.id === eventId);
        if (!ev) return null;

        const maxBeats = state.project.totalBars * 4;
        const nextStart = Math.min(maxBeats - 0.25, ev.startBeat + ev.durationBeats);
        const copy: BuiltinEvent = {
          ...ev,
          id: crypto.randomUUID(),
          startBeat: nextStart,
          durationBeats: Math.min(ev.durationBeats, maxBeats - nextStart),
          params: { ...ev.params },
        };

        set((curr) => ({
          project: {
            ...curr.project,
            builtinTrack: {
              ...curr.project.builtinTrack,
              events: [...curr.project.builtinTrack.events, copy].sort(
                (a, b) => a.startBeat - b.startBeat
              ),
            },
          },
        }));

        return copy.id;
      },

      // --- Phase 4: Vocal Chop Track ---
      updateVocalChopTrack: (patch) =>
        set((state) => ({
          project: {
            ...state.project,
            vocalChopTrack: {
              ...state.project.vocalChopTrack,
              ...patch,
              volume: Math.max(
                0,
                Math.min(1.5, patch.volume ?? state.project.vocalChopTrack.volume)
              ),
              duckingAmount: Math.max(
                0,
                Math.min(
                  1,
                  patch.duckingAmount ?? state.project.vocalChopTrack.duckingAmount
                )
              ),
              reverbMix: Math.max(
                0,
                Math.min(1, patch.reverbMix ?? state.project.vocalChopTrack.reverbMix)
              ),
              highpassHz: Math.max(
                250,
                Math.min(
                  4000,
                  patch.highpassHz ?? state.project.vocalChopTrack.highpassHz
                )
              ),
            },
          },
        })),

      upsertVocalSlice: (slice) =>
        set((state) => {
          const normalized: VocalSlice = {
            ...slice,
            startSec: Math.max(0, slice.startSec),
            endSec: Math.max(slice.startSec + 0.02, slice.endSec),
            semitoneOffset: Math.max(-12, Math.min(12, Math.round(slice.semitoneOffset))),
            gain: Math.max(0, Math.min(2.0, slice.gain)),
          };
          const exists = state.project.vocalChopTrack.slices.some(
            (s) => s.id === normalized.id
          );
          const nextSlices = exists
            ? state.project.vocalChopTrack.slices.map((s) =>
                s.id === normalized.id ? normalized : s
              )
            : [...state.project.vocalChopTrack.slices, normalized];

          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                slices: nextSlices
                  .sort((a, b) => sliceIndexFromId(a.id) - sliceIndexFromId(b.id))
                  .slice(0, 16),
              },
            },
          };
        }),

      updateVocalSlice: (sliceId, patch) =>
        set((state) => ({
          project: {
            ...state.project,
            vocalChopTrack: {
              ...state.project.vocalChopTrack,
              slices: state.project.vocalChopTrack.slices.map((s) => {
                if (s.id !== sliceId) return s;
                const nextStart = Math.max(0, patch.startSec ?? s.startSec);
                const nextEnd = Math.max(nextStart + 0.02, patch.endSec ?? s.endSec);
                return {
                  ...s,
                  ...patch,
                  startSec: nextStart,
                  endSec: nextEnd,
                  semitoneOffset: Math.max(
                    -12,
                    Math.min(12, Math.round(patch.semitoneOffset ?? s.semitoneOffset))
                  ),
                  gain: Math.max(0, Math.min(2.0, patch.gain ?? s.gain)),
                };
              }),
            },
          },
        })),

      removeVocalSlice: (sliceId) =>
        set((state) => ({
          project: {
            ...state.project,
            vocalChopTrack: {
              ...state.project.vocalChopTrack,
              slices: state.project.vocalChopTrack.slices.filter(
                (s) => s.id !== sliceId
              ),
              steps: state.project.vocalChopTrack.steps.filter(
                (st) => st.sliceId !== sliceId
              ),
            },
          },
        })),

      setVocalSlices: (slices) =>
        set((state) => {
          const validIds = new Set(slices.map((s) => s.id));
          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                slices: [...slices]
                  .sort((a, b) => sliceIndexFromId(a.id) - sliceIndexFromId(b.id))
                  .slice(0, 16),
                steps: state.project.vocalChopTrack.steps.filter((st) =>
                  validIds.has(st.sliceId)
                ),
              },
            },
          };
        }),

      upsertVocalChopStep: (step) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          const qBeat = quantizeSixteenthBeat(step.beat);
          if (qBeat < 0 || qBeat >= maxBeats) return state;

          const normalized: VocalChopStep = {
            beat: qBeat,
            sliceId: step.sliceId,
            semitoneOffset: Math.max(-12, Math.min(12, Math.round(step.semitoneOffset))),
            velocity: Math.max(0.05, Math.min(1.0, step.velocity)),
          };

          const filtered = state.project.vocalChopTrack.steps.filter(
            (s) => Math.abs(s.beat - qBeat) >= 0.001
          );

          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                steps: [...filtered, normalized].sort((a, b) => a.beat - b.beat),
              },
            },
          };
        }),

      updateVocalChopStep: (beat, patch) =>
        set((state) => {
          const qBeat = quantizeSixteenthBeat(beat);
          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                steps: state.project.vocalChopTrack.steps.map((s) => {
                  if (Math.abs(s.beat - qBeat) >= 0.001) return s;
                  return {
                    ...s,
                    ...patch,
                    beat: qBeat,
                    semitoneOffset: Math.max(
                      -12,
                      Math.min(12, Math.round(patch.semitoneOffset ?? s.semitoneOffset))
                    ),
                    velocity: Math.max(
                      0.05,
                      Math.min(1.0, patch.velocity ?? s.velocity)
                    ),
                  };
                }),
              },
            },
          };
        }),

      removeVocalChopStep: (beat) =>
        set((state) => {
          const qBeat = quantizeSixteenthBeat(beat);
          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                steps: state.project.vocalChopTrack.steps.filter(
                  (s) => Math.abs(s.beat - qBeat) >= 0.001
                ),
              },
            },
          };
        }),

      clearVocalChopStepsInRange: (startBeat, endBeat) =>
        set((state) => ({
          project: {
            ...state.project,
            vocalChopTrack: {
              ...state.project.vocalChopTrack,
              steps: state.project.vocalChopTrack.steps.filter(
                (s) => s.beat < startBeat - 0.001 || s.beat >= endBeat - 0.001
              ),
            },
          },
        })),

      pasteVocalChopPattern: (targetStartBeat, patternBeats, relativeSteps) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          const targetEndBeat = Math.min(maxBeats, targetStartBeat + patternBeats);

          const preserved = state.project.vocalChopTrack.steps.filter(
            (s) => s.beat < targetStartBeat - 0.001 || s.beat >= targetEndBeat - 0.001
          );
          const pasted: VocalChopStep[] = relativeSteps
            .map((s) => ({
              ...s,
              beat: quantizeSixteenthBeat(targetStartBeat + s.beat),
            }))
            .filter((s) => s.beat >= 0 && s.beat < maxBeats);

          return {
            project: {
              ...state.project,
              vocalChopTrack: {
                ...state.project.vocalChopTrack,
                steps: [...preserved, ...pasted].sort((a, b) => a.beat - b.beat),
              },
            },
          };
        }),
    }),
    {
      limit: 50,
      partialize: (state) => ({ project: state.project }),
    }
  )
);