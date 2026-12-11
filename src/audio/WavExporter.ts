import type { RemixProject } from '../types/project';
import { audioBufferCache } from './AudioBufferCache';
import { scheduleProjectGraph } from './RenderGraph';

const EXPORT_SAMPLE_RATE = 48000;

/**
 * プロジェクト内の最終イベント拍を自動検出（無音の書き出しすぎを防止）
 */
function detectLastBeat(project: RemixProject): number {
  let maxBeat = 0;

  for (const track of project.stemTracks) {
    for (const clip of track.clips) {
      maxBeat = Math.max(maxBeat, clip.startBeat + clip.durationBeats);
    }
  }
  for (const step of project.kickTrack.steps) {
    maxBeat = Math.max(maxBeat, step.beat + 1);
  }
  for (const ev of project.builtinTrack.events) {
    maxBeat = Math.max(maxBeat, ev.startBeat + ev.durationBeats);
  }
  for (const step of project.vocalChopTrack.steps) {
    maxBeat = Math.max(maxBeat, step.beat + 0.5);
  }

  return maxBeat > 0 ? maxBeat + 2 : 16; // 末尾に2拍分の余韻を付与
}

/**
 * AudioBufferを24-bit Signed Little-Endian PCM WAVのBlobへエンコード
 */
export function encodeAudioBufferToWav24(buffer: AudioBuffer): Blob {
  const numChannels = 2; // ステレオ固定
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 3; // 24-bit = 3 bytes
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF Header
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt Subchunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCMチャンクサイズ
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true); // BitsPerSample = 24

  // data Subchunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const channels = [left[i], right[i]];
    for (let ch = 0; ch < numChannels; ch++) {
      const clamped = Math.max(-1, Math.min(1, channels[ch]));
      const int24 =
        clamped < 0
          ? Math.max(-0x800000, Math.round(clamped * 0x800000))
          : Math.min(0x7fffff, Math.round(clamped * 0x7fffff));

      view.setUint8(offset, int24 & 0xff);
      view.setUint8(offset + 1, (int24 >> 8) & 0xff);
      view.setUint8(offset + 2, (int24 >> 16) & 0xff);
      offset += 3;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * プロジェクトを指定範囲（未指定時は自動検出）でWAVレンダリングしてダウンロード
 */
export async function exportProjectToWav(
  project: RemixProject,
  range?: { startBeat: number; endBeat: number }
): Promise<void> {
  const startBeat = range?.startBeat ?? 0;
  const endBeat = range?.endBeat ?? detectLastBeat(project);
  const durationSec = Math.max(0.5, (endBeat - startBeat) * (60 / project.bpm));
  const totalFrames = Math.ceil(durationSec * EXPORT_SAMPLE_RATE);

  const offlineCtx = new OfflineAudioContext(2, totalFrames, EXPORT_SAMPLE_RATE);

  scheduleProjectGraph(offlineCtx, project, audioBufferCache, {
    startBeat,
    endBeat,
    baseTime: 0,
  });

  const renderedBuffer = await offlineCtx.startRendering();
  const wavBlob = encodeAudioBufferToWav24(renderedBuffer);

  const url = URL.createObjectURL(wavBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.name.replace(/[^\w\-\s]/g, '_')}_${project.bpm}bpm.wav`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}