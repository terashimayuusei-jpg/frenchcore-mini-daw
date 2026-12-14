import { create } from 'zustand';
import { temporal } from 'zundo';
import { createDefaultLeadTrack, resolveLeadTrack } from '../audio/LeadSynthEngine';
import { getClipSourceSpeed } from '../audio/TimeStretch';
import { createDefaultBassTrack, resolveBassTrack } from '../audio/BassSynthEngine';
import type {
  AudioClip,
  AutomationPoint,
  BassNote,
  BassSynthParams,
  BassTrack,
  BuiltinEvent,
  BuiltinEventType,
  KickSlot,
  KickStep,
  KickTrack,
  LeadNote,
  LeadSynthParams,
  LeadTrack,
  MasterSettings,
  OneShotEvent,
  OneShotSample,
  OneShotTrack,
  RemixProject,
  StemTrack,
  LeadFilterPoint,
  LeadPitchBendPoint,
  VocalChopStep,
  VocalChopTrack,
  VocalSlice,
  SectionMarker,
  TrackMixSettings,
} from '../types/project';
import { resolveTrackMix } from '../types/project';

export { resolveLeadTrack, resolveBassTrack };

export const DEFAULT_KICK_SLOTS: readonly KickSlot[] = [
  { id: 'A', label: 'Kick A', color: '#f59e0b', fileId: null, gain: 1.0 },
  { id: 'B', label: 'Kick B', color: '#ec4899', fileId: null, gain: 1.0 },
  { id: 'C', label: 'Kick C', color: '#38bdf8', fileId: null, gain: 1.0 },
  { id: 'D', label: 'Kick D', color: '#a855f7', fileId: null, gain: 1.0 },
];

export const ONE_SHOT_COLOR_PALETTE = [
  '#2dd4bf', // teal
  '#fb7185', // rose
  '#60a5fa', // blue
  '#facc15', // yellow
  '#c084fc', // purple
  '#4ade80', // green
  '#fb923c', // orange
  '#f472b6', // pink
] as const;

export function resolveKickSlots(kickTrack: KickTrack): KickSlot[] {
  const existing = kickTrack.slots ?? [];
  return DEFAULT_KICK_SLOTS.map((def) => {
    const found = existing.find((s) => s.id === def.id);
    if (found) {
      return {
        ...def,
        ...found,
        fileId:
          def.id === 'A'
            ? (found.fileId ?? kickTrack.kickFileId)
            : found.fileId,
      };
    }
    return {
      ...def,
      fileId: def.id === 'A' ? kickTrack.kickFileId : null,
    };
  });
}

export function createInitialOneShotTrack(): OneShotTrack {
  return {
    volume: 1.0,
    muted: false,
    solo: false,
    duckingAmount: 0.25,
    samples: [],
    events: [],
  };
}

export function resolveOneShotTrack(track?: OneShotTrack): OneShotTrack {
  if (!track) return createInitialOneShotTrack();
  return {
    volume: track.volume ?? 1.0,
    muted: Boolean(track.muted),
    solo: Boolean(track.solo),
    duckingAmount: track.duckingAmount ?? 0.25,
    duckingMode: track.duckingMode ?? 'kick',
    duckingReleaseRatio: track.duckingReleaseRatio ?? 0.55,
    duckingCurve: track.duckingCurve ?? 'smooth',
    samples: Array.isArray(track.samples) ? track.samples : [],
    events: Array.isArray(track.events) ? track.events : [],
  };
}

const sliceIndexFromId = (id: string): number => {
  const num = Number.parseInt(id.replace(/^S/i, ''), 10);
  return Number.isFinite(num) ? num : 99;
};

const quantizeSixteenthBeat = (beat: number): number =>
  Math.round(beat * 4) / 4;

const roundBeat3 = (beat: number): number => Math.round(beat * 1000) / 1000;

export const createInitialProject = (): RemixProject => ({
  version: 1,
  name: 'Untitled Frenchcore Remix',
  bpm: 200,
  totalBars: 64,
  sectionMarkers: [
    { id: 'sec-intro', bar: 0, label: 'Intro', color: '#38bdf8' },
  ],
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
    slots: DEFAULT_KICK_SLOTS.map((s) => ({ ...s })),
    volume: 1.0,
    muted: false,
    solo: false,
    steps: Array.from({ length: 16 }, (_, i) => ({
      beat: i,
      semitoneOffset: 0,
      velocity: 1.0,
      slotId: 'A',
    })),
  },
  builtinTrack: {
    volume: 0.85,
    muted: false,
    duckingAmount: 0.7,
    duckingMode: 'kick',
    duckingReleaseRatio: 0.58,
    duckingCurve: 'smooth',
    laneVolumes: {
      'riser-noise': 1.0,
      impact: 1.0,
      'snare-buildup': 1.0,
      'offbeat-hat': 1.0,
      'supersaw-chords': 1.0,
    },
    laneMuted: {},
    laneDucking: {
      'riser-noise': 0.75,
      impact: 0,
      'snare-buildup': 0,
      'offbeat-hat': 0,
      'supersaw-chords': 0.8,
    },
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
  oneShotTrack: createInitialOneShotTrack(),
  leadTrack: createDefaultLeadTrack(),
  bassTrack: createDefaultBassTrack(),
  master: {
    volume: 1.0,
    clipperDrive: 1.4,
    limiterThresholdDb: -0.5,
  },
  trackMix: {},
});

interface ProjectStoreState {
  project: RemixProject;
  // プロジェクト全体操作
  setProjectName: (name: string) => void;
  setBpm: (bpm: number) => void;
  setLoop: (enabled: boolean, startBeat?: number, endBeat?: number) => void;
  updateMaster: (patch: Partial<MasterSettings>) => void;
  loadProject: (project: RemixProject) => void;
  setTotalBars: (totalBars: number) => void;
  addSectionMarker: (marker: SectionMarker) => void;
  updateSectionMarker: (markerId: string, patch: Partial<SectionMarker>) => void;
  removeSectionMarker: (markerId: string) => void;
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
  setKickSlotFile: (slotId: string, fileId: string | null) => void;
  updateKickSlot: (slotId: string, patch: Partial<KickSlot>) => void;
  updateKickTrack: (patch: Partial<RemixProject['kickTrack']>) => void;
  toggleKickStep: (beat: number, slotId?: string) => void;
  setKickStepPitch: (beat: number, semitoneOffset: number) => void;
  setKickStepVelocity: (beat: number, velocity: number) => void;
  setKickStepSlot: (beat: number, slotId: string) => void;
  setKickSlotInRange: (startBeat: number, endBeat: number, slotId: string) => void;
  insertKickRoll: (options: {
    startBeat: number;
    durationBeats: number;
    division: 8 | 16 | 32;
    slotId: string;
    pitchRiseSemitones: number;
    crescendo: boolean;
  }) => void;
  setKickSteps: (steps: KickStep[]) => void;
  pasteKickPattern: (
    targetStartBeat: number,
    patternBeats: number,
    relativeSteps: KickStep[]
  ) => void;
  // Builtin Synth / FX トラック操作
  updateBuiltinTrack: (patch: Partial<RemixProject['builtinTrack']>) => void;
  setBuiltinLaneVolume: (type: BuiltinEventType, volume: number) => void;
  toggleBuiltinLaneMute: (type: BuiltinEventType) => void;
  setBuiltinLaneDucking: (type: BuiltinEventType, amount: number) => void;
  addBuiltinEvent: (event: BuiltinEvent) => void;
  updateBuiltinEvent: (eventId: string, patch: Partial<BuiltinEvent>) => void;
  removeBuiltinEvent: (eventId: string) => void;
  duplicateBuiltinEvent: (eventId: string) => string | null;
  // Vocal Chop トラック操作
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
  // One-Shot サンプラートラック操作（Step B 新設）
  updateOneShotTrack: (patch: Partial<OneShotTrack>) => void;
  addOneShotSample: (sample: OneShotSample) => void;
  updateOneShotSample: (sampleId: string, patch: Partial<OneShotSample>) => void;
  removeOneShotSample: (sampleId: string) => void;
  addOneShotEvent: (event: OneShotEvent) => void;
  updateOneShotEvent: (eventId: string, patch: Partial<OneShotEvent>) => void;
  removeOneShotEvent: (eventId: string) => void;
  duplicateOneShotEvent: (eventId: string, offsetBeats?: number) => string | null;
  // Lead Synth トラック操作
  updateLeadTrack: (patch: Partial<Omit<LeadTrack, 'params' | 'notes'>>) => void;
  updateLeadParams: (patch: Partial<LeadSynthParams>) => void;
  applyLeadPreset: (params: LeadSynthParams) => void;
  addLeadNote: (note: LeadNote) => void;
  updateLeadNote: (noteId: string, patch: Partial<LeadNote>) => void;
  removeLeadNote: (noteId: string) => void;
  clearLeadNotes: () => void;
  addLeadNotes: (notes: LeadNote[]) => void;
  updateLeadNotes: (updates: Array<{ id: string; patch: Partial<LeadNote> }>) => void;
  removeLeadNotes: (noteIds: string[]) => void;
  replaceLeadNotes: (removeIds: string[], addNotes: LeadNote[]) => void;
  setLeadPitchBendAutomation: (points: LeadPitchBendPoint[]) => void;
  setLeadFilterAutomation: (points: LeadFilterPoint[]) => void;
  // Bass Synth トラック操作
  updateBassTrack: (patch: Partial<Omit<BassTrack, 'params' | 'notes'>>) => void;
  updateBassParams: (patch: Partial<BassSynthParams>) => void;
  applyBassPreset: (params: BassSynthParams) => void;
  addBassNote: (note: BassNote) => void;
  addBassNotes: (notes: BassNote[]) => void;
  updateBassNote: (noteId: string, patch: Partial<BassNote>) => void;
  removeBassNote: (noteId: string) => void;
  clearBassNotes: () => void;
  // トラック別 EQ & Pan ミックス操作
  updateTrackMix: (trackKey: string, patch: Partial<TrackMixSettings>) => void;
  resetTrackMix: (trackKey: string) => void;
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

      setTotalBars: (totalBars) =>
        set((state) => {
          const clampedBars = Math.max(8, Math.min(256, Math.round(totalBars)));
          const maxBeats = clampedBars * 4;
          const nextLoopEnd = Math.min(maxBeats, state.project.loopEndBeat);
          const nextLoopStart = Math.min(
            Math.max(0, nextLoopEnd - 1),
            state.project.loopStartBeat
          );
          const nextMarkers = (state.project.sectionMarkers ?? []).filter(
            (m) => m.bar < clampedBars
          );
          return {
            project: {
              ...state.project,
              totalBars: clampedBars,
              loopStartBeat: nextLoopStart,
              loopEndBeat: Math.max(nextLoopStart + 1, nextLoopEnd),
              sectionMarkers: nextMarkers,
            },
          };
        }),

      addSectionMarker: (marker) =>
        set((state) => {
          const clampedBar = Math.max(
            0,
            Math.min(state.project.totalBars - 1, Math.round(marker.bar))
          );
          const existing = state.project.sectionMarkers ?? [];
          const filtered = existing.filter((m) => m.bar !== clampedBar);
          return {
            project: {
              ...state.project,
              sectionMarkers: [
                ...filtered,
                { ...marker, bar: clampedBar },
              ].sort((a, b) => a.bar - b.bar),
            },
          };
        }),

      updateSectionMarker: (markerId, patch) =>
        set((state) => {
          const existing = state.project.sectionMarkers ?? [];
          const next = existing
            .map((m) => {
              if (m.id !== markerId) return m;
              const nextBar =
                patch.bar !== undefined
                  ? Math.max(0, Math.min(state.project.totalBars - 1, Math.round(patch.bar)))
                  : m.bar;
              return { ...m, ...patch, bar: nextBar };
            })
            .sort((a, b) => a.bar - b.bar);
          return {
            project: {
              ...state.project,
              sectionMarkers: next,
            },
          };
        }),

      removeSectionMarker: (markerId) =>
        set((state) => ({
          project: {
            ...state.project,
            sectionMarkers: (state.project.sectionMarkers ?? []).filter(
              (m) => m.id !== markerId
            ),
          },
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

      loadProject: (project) =>
        set({
          project: {
            ...project,
            sectionMarkers: Array.isArray(project.sectionMarkers)
              ? project.sectionMarkers
              : [],
            kickTrack: {
              ...project.kickTrack,
              slots: resolveKickSlots(project.kickTrack),
            },
            oneShotTrack: resolveOneShotTrack(project.oneShotTrack),
            leadTrack: resolveLeadTrack(project.leadTrack),
            bassTrack: resolveBassTrack(project.bassTrack),
            trackMix: project.trackMix ?? {},
          },
        }),

      updateTrackMix: (trackKey, patch) =>
        set((state) => {
          const current = resolveTrackMix(state.project.trackMix?.[trackKey]);
          const next = resolveTrackMix({ ...current, ...patch });
          return {
            project: {
              ...state.project,
              trackMix: {
                ...(state.project.trackMix ?? {}),
                [trackKey]: next,
              },
            },
          };
        }),

      resetTrackMix: (trackKey) =>
        set((state) => {
          const nextMap = { ...(state.project.trackMix ?? {}) };
          delete nextMap[trackKey];
          return {
            project: {
              ...state.project,
              trackMix: nextMap,
            },
          };
        }),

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
        const sourceSpeed = getClipSourceSpeed(clip, state.project.bpm);
        const rightOffsetSec = clip.offsetSec + leftDuration * secPerBeat * sourceSpeed;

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

      // --- Kickトラック操作 ---
      setKickFile: (fileId, isPunch = false) =>
        set((state) => {
          if (isPunch) {
            return {
              project: {
                ...state.project,
                kickTrack: {
                  ...state.project.kickTrack,
                  punchFileId: fileId,
                },
              },
            };
          }
          const slots = resolveKickSlots(state.project.kickTrack).map((s) =>
            s.id === 'A' ? { ...s, fileId } : s
          );
          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                kickFileId: fileId,
                slots,
              },
            },
          };
        }),

      setKickSlotFile: (slotId, fileId) =>
        set((state) => {
          const slots = resolveKickSlots(state.project.kickTrack).map((s) =>
            s.id === slotId ? { ...s, fileId } : s
          );
          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                kickFileId:
                  slotId === 'A' ? fileId : state.project.kickTrack.kickFileId,
                slots,
              },
            },
          };
        }),

      updateKickSlot: (slotId, patch) =>
        set((state) => {
          const slots = resolveKickSlots(state.project.kickTrack).map((s) => {
            if (s.id !== slotId) return s;
            return {
              ...s,
              ...patch,
              gain: Math.max(0, Math.min(1.5, patch.gain ?? s.gain)),
            };
          });
          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                slots,
              },
            },
          };
        }),

      updateKickTrack: (patch) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: { ...state.project.kickTrack, ...patch },
          },
        })),

      toggleKickStep: (beat, slotId = 'A') =>
        set((state) => {
          const qBeat = roundBeat3(beat);
          const exists = state.project.kickTrack.steps.some(
            (s) => Math.abs(s.beat - qBeat) < 0.001
          );
          const steps = exists
            ? state.project.kickTrack.steps.filter(
                (s) => Math.abs(s.beat - qBeat) >= 0.001
              )
            : [
                ...state.project.kickTrack.steps,
                { beat: qBeat, semitoneOffset: 0, velocity: 1.0, slotId },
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

      setKickStepVelocity: (beat, velocity) =>
        set((state) => {
          const clamped = Math.max(0.05, Math.min(1.0, Math.round(velocity * 100) / 100));
          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                steps: state.project.kickTrack.steps.map((s) =>
                  Math.abs(s.beat - beat) < 0.001 ? { ...s, velocity: clamped } : s
                ),
              },
            },
          };
        }),

      setKickStepSlot: (beat, slotId) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: {
              ...state.project.kickTrack,
              steps: state.project.kickTrack.steps.map((s) =>
                Math.abs(s.beat - beat) < 0.001 ? { ...s, slotId } : s
              ),
            },
          },
        })),

      setKickSlotInRange: (startBeat, endBeat, slotId) =>
        set((state) => ({
          project: {
            ...state.project,
            kickTrack: {
              ...state.project.kickTrack,
              steps: state.project.kickTrack.steps.map((s) =>
                s.beat >= startBeat - 0.001 && s.beat < endBeat - 0.001
                  ? { ...s, slotId }
                  : s
              ),
            },
          },
        })),

      insertKickRoll: ({
        startBeat,
        durationBeats,
        division,
        slotId,
        pitchRiseSemitones,
        crescendo,
      }) =>
        set((state) => {
          const maxBeats = state.project.totalBars * 4;
          const clampedStart = Math.max(0, Math.min(maxBeats - 0.25, roundBeat3(startBeat)));
          const endBeat = Math.min(maxBeats, roundBeat3(clampedStart + durationBeats));
          const stepBeats = 4 / division;

          const preserved = state.project.kickTrack.steps.filter(
            (s) => s.beat < clampedStart - 0.001 || s.beat >= endBeat - 0.001
          );

          const generated: KickStep[] = [];
          const count = Math.max(1, Math.round((endBeat - clampedStart) / stepBeats));
          for (let i = 0; i < count; i++) {
            const b = roundBeat3(clampedStart + i * stepBeats);
            if (b >= endBeat - 0.001 || b >= maxBeats) break;
            const progress = count > 1 ? i / (count - 1) : 1;
            const semitoneOffset = Math.max(
              -12,
              Math.min(12, Math.round(pitchRiseSemitones * progress))
            );
            const velocity = crescendo
              ? Math.round((0.35 + 0.65 * progress) * 100) / 100
              : 1.0;

            generated.push({
              beat: b,
              semitoneOffset,
              velocity,
              slotId,
            });
          }

          return {
            project: {
              ...state.project,
              kickTrack: {
                ...state.project.kickTrack,
                steps: [...preserved, ...generated].sort((a, b) => a.beat - b.beat),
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
              beat: roundBeat3(targetStartBeat + s.beat),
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

      // --- Builtin Synth / FX トラック操作 ---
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

      setBuiltinLaneVolume: (type, volume) =>
        set((state) => ({
          project: {
            ...state.project,
            builtinTrack: {
              ...state.project.builtinTrack,
              laneVolumes: {
                ...(state.project.builtinTrack.laneVolumes ?? {}),
                [type]: Math.max(0, Math.min(1.5, volume)),
              },
            },
          },
        })),

      toggleBuiltinLaneMute: (type) =>
        set((state) => {
          const prevMuted = Boolean(state.project.builtinTrack.laneMuted?.[type]);
          return {
            project: {
              ...state.project,
              builtinTrack: {
                ...state.project.builtinTrack,
                laneMuted: {
                  ...(state.project.builtinTrack.laneMuted ?? {}),
                  [type]: !prevMuted,
                },
              },
            },
          };
        }),

      setBuiltinLaneDucking: (type, amount) =>
        set((state) => ({
          project: {
            ...state.project,
            builtinTrack: {
              ...state.project.builtinTrack,
              laneDucking: {
                ...(state.project.builtinTrack.laneDucking ?? {}),
                [type]: Math.max(0, Math.min(1, amount)),
              },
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

      // --- Vocal Chop Track ---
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

      // --- One-Shot サンプラートラック操作（Step B） ---
      updateOneShotTrack: (patch) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                ...patch,
                volume: Math.max(0, Math.min(1.5, patch.volume ?? current.volume)),
                duckingAmount: Math.max(
                  0,
                  Math.min(1, patch.duckingAmount ?? current.duckingAmount)
                ),
              },
            },
          };
        }),

      addOneShotSample: (sample) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                samples: [...current.samples, sample],
              },
            },
          };
        }),

      updateOneShotSample: (sampleId, patch) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                samples: current.samples.map((s) =>
                  s.id === sampleId
                    ? {
                        ...s,
                        ...patch,
                        gain: Math.max(0, Math.min(1.5, patch.gain ?? s.gain)),
                      }
                    : s
                ),
              },
            },
          };
        }),

      removeOneShotSample: (sampleId) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                samples: current.samples.filter((s) => s.id !== sampleId),
                events: current.events.filter((ev) => ev.sampleId !== sampleId),
              },
            },
          };
        }),

      addOneShotEvent: (event) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          const maxBeats = state.project.totalBars * 4;
          const clampedBeat = Math.max(
            0,
            Math.min(maxBeats - 0.25, roundBeat3(event.beat))
          );
          const normalized: OneShotEvent = {
            ...event,
            beat: clampedBeat,
            volume: Math.max(0, Math.min(1.5, event.volume)),
            semitoneOffset: Math.max(
              -12,
              Math.min(12, Math.round(event.semitoneOffset))
            ),
          };
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                events: [...current.events, normalized].sort((a, b) => a.beat - b.beat),
              },
            },
          };
        }),

      updateOneShotEvent: (eventId, patch) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          const maxBeats = state.project.totalBars * 4;
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                events: current.events
                  .map((ev) => {
                    if (ev.id !== eventId) return ev;
                    const nextBeat = Math.max(
                      0,
                      Math.min(maxBeats - 0.25, roundBeat3(patch.beat ?? ev.beat))
                    );
                    return {
                      ...ev,
                      ...patch,
                      beat: nextBeat,
                      volume: Math.max(0, Math.min(1.5, patch.volume ?? ev.volume)),
                      semitoneOffset: Math.max(
                        -12,
                        Math.min(
                          12,
                          Math.round(patch.semitoneOffset ?? ev.semitoneOffset)
                        )
                      ),
                    };
                  })
                  .sort((a, b) => a.beat - b.beat),
              },
            },
          };
        }),

      removeOneShotEvent: (eventId) =>
        set((state) => {
          const current = resolveOneShotTrack(state.project.oneShotTrack);
          return {
            project: {
              ...state.project,
              oneShotTrack: {
                ...current,
                events: current.events.filter((ev) => ev.id !== eventId),
              },
            },
          };
        }),

      duplicateOneShotEvent: (eventId, offsetBeats = 1) => {
        const state = get();
        const current = resolveOneShotTrack(state.project.oneShotTrack);
        const ev = current.events.find((e) => e.id === eventId);
        if (!ev) return null;

        const maxBeats = state.project.totalBars * 4;
        const nextBeat = Math.min(maxBeats - 0.25, roundBeat3(ev.beat + offsetBeats));
        const copy: OneShotEvent = {
          ...ev,
          id: crypto.randomUUID(),
          beat: nextBeat,
        };

        set((curr) => {
          const latest = resolveOneShotTrack(curr.project.oneShotTrack);
          return {
            project: {
              ...curr.project,
              oneShotTrack: {
                ...latest,
                events: [...latest.events, copy].sort((a, b) => a.beat - b.beat),
              },
            },
          };
        });

        return copy.id;
      },

      // --- Lead Synth トラック操作 ---
      updateLeadTrack: (patch) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                ...patch,
                volume: Math.max(0, Math.min(1.5, patch.volume ?? curr.volume)),
                duckingAmount: Math.max(
                  0,
                  Math.min(1, patch.duckingAmount ?? curr.duckingAmount)
                ),
              },
            },
          };
        }),

      updateLeadParams: (patch) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                params: { ...curr.params, ...patch },
              },
            },
          };
        }),

      applyLeadPreset: (params) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                params: { ...params },
              },
            },
          };
        }),

      addLeadNote: (note) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const clampedStart = Math.max(
            0,
            Math.min(maxBeats - 0.125, roundBeat3(note.startBeat))
          );
          const clampedDur = Math.max(
            0.0625,
            Math.min(maxBeats - clampedStart, roundBeat3(note.durationBeats))
          );
          const normalized: LeadNote = {
            ...note,
            midi: Math.max(36, Math.min(96, Math.round(note.midi))),
            startBeat: clampedStart,
            durationBeats: clampedDur,
            velocity: Math.max(0.08, Math.min(1.0, note.velocity)),
          };
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: [...curr.notes, normalized].sort(
                  (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
                ),
              },
            },
          };
        }),

      updateLeadNote: (noteId, patch) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: curr.notes
                  .map((n) => {
                    if (n.id !== noteId) return n;
                    const nextStart = Math.max(
                      0,
                      Math.min(maxBeats - 0.125, roundBeat3(patch.startBeat ?? n.startBeat))
                    );
                    const nextDur = Math.max(
                      0.0625,
                      Math.min(
                        maxBeats - nextStart,
                        roundBeat3(patch.durationBeats ?? n.durationBeats)
                      )
                    );
                    return {
                      ...n,
                      ...patch,
                      midi: Math.max(36, Math.min(96, Math.round(patch.midi ?? n.midi))),
                      startBeat: nextStart,
                      durationBeats: nextDur,
                      velocity: Math.max(0.08, Math.min(1.0, patch.velocity ?? n.velocity)),
                    };
                  })
                  .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi),
              },
            },
          };
        }),

      removeLeadNote: (noteId) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: curr.notes.filter((n) => n.id !== noteId),
              },
            },
          };
        }),

      clearLeadNotes: () =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: [],
              },
            },
          };
        }),

      addLeadNotes: (notes) =>
        set((state) => {
          if (notes.length === 0) return state;
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const normalized = notes.map((note) => {
            const clampedStart = Math.max(
              0,
              Math.min(maxBeats - 0.125, roundBeat3(note.startBeat))
            );
            const clampedDur = Math.max(
              0.0625,
              Math.min(maxBeats - clampedStart, roundBeat3(note.durationBeats))
            );
            return {
              ...note,
              midi: Math.max(36, Math.min(96, Math.round(note.midi))),
              startBeat: clampedStart,
              durationBeats: clampedDur,
              velocity: Math.max(0.08, Math.min(1.0, note.velocity)),
            };
          });
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: [...curr.notes, ...normalized].sort(
                  (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
                ),
              },
            },
          };
        }),

      updateLeadNotes: (updates) =>
        set((state) => {
          if (updates.length === 0) return state;
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const map = new Map(updates.map((u) => [u.id, u.patch]));
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: curr.notes
                  .map((n) => {
                    const patch = map.get(n.id);
                    if (!patch) return n;
                    const nextStart = Math.max(
                      0,
                      Math.min(maxBeats - 0.125, roundBeat3(patch.startBeat ?? n.startBeat))
                    );
                    const nextDur = Math.max(
                      0.0625,
                      Math.min(
                        maxBeats - nextStart,
                        roundBeat3(patch.durationBeats ?? n.durationBeats)
                      )
                    );
                    return {
                      ...n,
                      ...patch,
                      midi: Math.max(36, Math.min(96, Math.round(patch.midi ?? n.midi))),
                      startBeat: nextStart,
                      durationBeats: nextDur,
                      velocity: Math.max(0.08, Math.min(1.0, patch.velocity ?? n.velocity)),
                    };
                  })
                  .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi),
              },
            },
          };
        }),

      removeLeadNotes: (noteIds) =>
        set((state) => {
          if (noteIds.length === 0) return state;
          const curr = resolveLeadTrack(state.project.leadTrack);
          const removeSet = new Set(noteIds);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: curr.notes.filter((n) => !removeSet.has(n.id)),
              },
            },
          };
        }),

      replaceLeadNotes: (removeIds, addNotes) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const removeSet = new Set(removeIds);
          const preserved = curr.notes.filter((n) => !removeSet.has(n.id));
          const normalized = addNotes.map((note) => {
            const clampedStart = Math.max(
              0,
              Math.min(maxBeats - 0.125, roundBeat3(note.startBeat))
            );
            const clampedDur = Math.max(
              0.0625,
              Math.min(maxBeats - clampedStart, roundBeat3(note.durationBeats))
            );
            return {
              ...note,
              midi: Math.max(36, Math.min(96, Math.round(note.midi))),
              startBeat: clampedStart,
              durationBeats: clampedDur,
              velocity: Math.max(0.08, Math.min(1.0, note.velocity)),
            };
          });
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                notes: [...preserved, ...normalized].sort(
                  (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
                ),
              },
            },
          };
        }),

      setLeadPitchBendAutomation: (points) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const normalized = [...points]
            .map((p) => ({
              beat: Math.max(0, Math.min(maxBeats, roundBeat3(p.beat))),
              semitones: Math.max(-12, Math.min(12, Math.round(p.semitones * 10) / 10)),
            }))
            .sort((a, b) => a.beat - b.beat);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                pitchBendAutomation: normalized,
              },
            },
          };
        }),

      setLeadFilterAutomation: (points) =>
        set((state) => {
          const curr = resolveLeadTrack(state.project.leadTrack);
          const maxBeats = state.project.totalBars * 4;
          const normalized = [...points]
            .map((p) => ({
              beat: Math.max(0, Math.min(maxBeats, roundBeat3(p.beat))),
              cutoffHz: Math.max(200, Math.min(18000, Math.round(p.cutoffHz))),
            }))
            .sort((a, b) => a.beat - b.beat);
          return {
            project: {
              ...state.project,
              leadTrack: {
                ...curr,
                filterAutomation: normalized,
              },
            },
          };
        }),

      // --- Bass Synth トラック操作 ---
      updateBassTrack: (patch) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                ...patch,
                volume: Math.max(0, Math.min(1.5, patch.volume ?? curr.volume)),
                duckingAmount: Math.max(
                  0,
                  Math.min(1, patch.duckingAmount ?? curr.duckingAmount)
                ),
              },
            },
          };
        }),

      updateBassParams: (patch) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                params: { ...curr.params, ...patch },
              },
            },
          };
        }),

      applyBassPreset: (params) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                params: { ...params },
              },
            },
          };
        }),

      addBassNote: (note) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          const maxBeats = state.project.totalBars * 4;
          const clampedStart = Math.max(
            0,
            Math.min(maxBeats - 0.125, roundBeat3(note.startBeat))
          );
          const clampedDur = Math.max(
            0.0625,
            Math.min(maxBeats - clampedStart, roundBeat3(note.durationBeats))
          );
          const normalized: BassNote = {
            ...note,
            midi: Math.max(24, Math.min(60, Math.round(note.midi))),
            startBeat: clampedStart,
            durationBeats: clampedDur,
            velocity: Math.max(0.1, Math.min(1.0, note.velocity)),
          };
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                notes: [...curr.notes, normalized].sort(
                  (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
                ),
              },
            },
          };
        }),

      addBassNotes: (notes) =>
        set((state) => {
          if (notes.length === 0) return state;
          const curr = resolveBassTrack(state.project.bassTrack);
          const maxBeats = state.project.totalBars * 4;
          const normalized = notes.map((note) => {
            const clampedStart = Math.max(
              0,
              Math.min(maxBeats - 0.125, roundBeat3(note.startBeat))
            );
            const clampedDur = Math.max(
              0.0625,
              Math.min(maxBeats - clampedStart, roundBeat3(note.durationBeats))
            );
            return {
              ...note,
              midi: Math.max(24, Math.min(60, Math.round(note.midi))),
              startBeat: clampedStart,
              durationBeats: clampedDur,
              velocity: Math.max(0.1, Math.min(1.0, note.velocity)),
            };
          });
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                notes: [...curr.notes, ...normalized].sort(
                  (a, b) => a.startBeat - b.startBeat || a.midi - b.midi
                ),
              },
            },
          };
        }),

      updateBassNote: (noteId, patch) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          const maxBeats = state.project.totalBars * 4;
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                notes: curr.notes
                  .map((n) => {
                    if (n.id !== noteId) return n;
                    const nextStart = Math.max(
                      0,
                      Math.min(maxBeats - 0.125, roundBeat3(patch.startBeat ?? n.startBeat))
                    );
                    const nextDur = Math.max(
                      0.0625,
                      Math.min(
                        maxBeats - nextStart,
                        roundBeat3(patch.durationBeats ?? n.durationBeats)
                      )
                    );
                    return {
                      ...n,
                      ...patch,
                      midi: Math.max(24, Math.min(60, Math.round(patch.midi ?? n.midi))),
                      startBeat: nextStart,
                      durationBeats: nextDur,
                      velocity: Math.max(0.1, Math.min(1.0, patch.velocity ?? n.velocity)),
                    };
                  })
                  .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi),
              },
            },
          };
        }),

      removeBassNote: (noteId) =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                notes: curr.notes.filter((n) => n.id !== noteId),
              },
            },
          };
        }),

      clearBassNotes: () =>
        set((state) => {
          const curr = resolveBassTrack(state.project.bassTrack);
          return {
            project: {
              ...state.project,
              bassTrack: {
                ...curr,
                notes: [],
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