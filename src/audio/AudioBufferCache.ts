export interface CachedAudioEntry {
  fileId: string;
  fileName: string;
  buffer: AudioBuffer;
  rawArrayBuffer: ArrayBuffer; // IndexedDB保存・再デコード用
}

export interface WaveformPeaks {
  min: Float32Array;
  max: Float32Array;
  samplesPerPeak: number;
  length: number;
}

const PEAK_BUCKET_SIZES = [128, 512, 2048, 8192] as const;

export class AudioBufferCache {
  private entries = new Map<string, CachedAudioEntry>();
  private stretchedCache = new Map<string, AudioBuffer>();
  private peakCache = new Map<string, Map<number, WaveformPeaks>>();

  async decodeAndStore(
    ctx: BaseAudioContext,
    file: File,
    explicitFileId?: string
  ): Promise<CachedAudioEntry> {
    const rawArrayBuffer = await file.arrayBuffer();
    const fileId = explicitFileId ?? crypto.randomUUID();
    return this.decodeFromArrayBuffer(ctx, rawArrayBuffer, fileId, file.name);
  }

  /**
   * IndexedDBから復元したArrayBufferをデコードしてキャッシュ登録
   */
  async decodeFromArrayBuffer(
    ctx: BaseAudioContext,
    rawArrayBuffer: ArrayBuffer,
    fileId: string,
    fileName: string
  ): Promise<CachedAudioEntry> {
    // decodeAudioDataはArrayBufferをdetachするためコピーを渡す
    const buffer = await ctx.decodeAudioData(rawArrayBuffer.slice(0));
    const entry: CachedAudioEntry = {
      fileId,
      fileName,
      buffer,
      rawArrayBuffer,
    };
    this.entries.set(fileId, entry);
    this.peakCache.delete(fileId);
    return entry;
  }

  getBuffer(fileId: string | null): AudioBuffer | null {
    if (!fileId) return null;
    return this.entries.get(fileId)?.buffer ?? null;
  }

  getEntry(fileId: string): CachedAudioEntry | undefined {
    return this.entries.get(fileId);
  }

  getAllEntries(): CachedAudioEntry[] {
    return Array.from(this.entries.values());
  }

  /**
   * 指定された1ピクセルあたりサンプル数に最適なキャッシュ済みピークデータを返す
   */
  getWaveformPeaks(fileId: string, targetSamplesPerPixel: number): WaveformPeaks | null {
    const buffer = this.getBuffer(fileId);
    if (!buffer) return null;

    // 1ピクセルあたり1〜4バケット程度になる最大バケットサイズを選択
    let chosenBucket: number = PEAK_BUCKET_SIZES[0];
    for (const size of PEAK_BUCKET_SIZES) {
      if (size <= Math.max(128, targetSamplesPerPixel * 0.5)) {
        chosenBucket = size;
      }
    }

    let filePeaks = this.peakCache.get(fileId);
    if (!filePeaks) {
      filePeaks = new Map();
      this.peakCache.set(fileId, filePeaks);
    }

    const existing = filePeaks.get(chosenBucket);
    if (existing) return existing;

    const computed = this.computePeaks(buffer, chosenBucket);
    filePeaks.set(chosenBucket, computed);
    return computed;
  }

  private computePeaks(buffer: AudioBuffer, samplesPerPeak: number): WaveformPeaks {
    const channelCount = buffer.numberOfChannels;
    const totalSamples = buffer.length;
    const peakCount = Math.ceil(totalSamples / samplesPerPeak);
    const min = new Float32Array(peakCount);
    const max = new Float32Array(peakCount);

    const channels: Float32Array[] = [];
    for (let ch = 0; ch < channelCount; ch++) {
      channels.push(buffer.getChannelData(ch));
    }

    for (let i = 0; i < peakCount; i++) {
      const start = i * samplesPerPeak;
      const end = Math.min(totalSamples, start + samplesPerPeak);
      let lo = 1.0;
      let hi = -1.0;

      for (let s = start; s < end; s++) {
        // ステレオ以上は平均値でモノラル波形エンベロープ化
        let sample = 0;
        for (let ch = 0; ch < channelCount; ch++) {
          sample += channels[ch][s];
        }
        sample /= channelCount;
        if (sample < lo) lo = sample;
        if (sample > hi) hi = sample;
      }

      min[i] = lo > hi ? 0 : lo;
      max[i] = lo > hi ? 0 : hi;
    }

    return { min, max, samplesPerPeak, length: peakCount };
  }

  // Phase 5用：ストレッチ済みAudioBufferのキャッシュ取得/登録
  getStretchedBuffer(cacheKey: string): AudioBuffer | null {
    return this.stretchedCache.get(cacheKey) ?? null;
  }

  setStretchedBuffer(cacheKey: string, buffer: AudioBuffer): void {
    this.stretchedCache.set(cacheKey, buffer);
  }

  clear(): void {
    this.entries.clear();
    this.stretchedCache.clear();
    this.peakCache.clear();
  }
}

export const audioBufferCache = new AudioBufferCache();