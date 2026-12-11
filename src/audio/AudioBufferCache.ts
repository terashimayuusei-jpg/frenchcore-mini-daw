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
const MAX_STRETCHED_CACHE_ENTRIES = 48;

export class AudioBufferCache {
  private entries = new Map<string, CachedAudioEntry>();
  private stretchedCache = new Map<string, AudioBuffer>();
  private peakCache = new Map<string, Map<number, WaveformPeaks>>();
  private stretchedPeakCache = new Map<string, Map<number, WaveformPeaks>>();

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
   * 元音声バッファ用：指定ピクセル密度に最適なキャッシュ済みピークデータを返す
   */
  getWaveformPeaks(fileId: string, targetSamplesPerPixel: number): WaveformPeaks | null {
    const buffer = this.getBuffer(fileId);
    if (!buffer) return null;
    return this.getOrComputePeaks(this.peakCache, fileId, buffer, targetSamplesPerPixel);
  }

  /**
   * ストレッチ済みバッファ用：指定ピクセル密度に最適なキャッシュ済みピークデータを返す
   */
  getStretchedWaveformPeaks(
    cacheKey: string,
    targetSamplesPerPixel: number
  ): WaveformPeaks | null {
    const buffer = this.getStretchedBuffer(cacheKey);
    if (!buffer) return null;
    return this.getOrComputePeaks(
      this.stretchedPeakCache,
      cacheKey,
      buffer,
      targetSamplesPerPixel
    );
  }

  private getOrComputePeaks(
    store: Map<string, Map<number, WaveformPeaks>>,
    key: string,
    buffer: AudioBuffer,
    targetSamplesPerPixel: number
  ): WaveformPeaks {
    let chosenBucket: number = PEAK_BUCKET_SIZES[0];
    for (const size of PEAK_BUCKET_SIZES) {
      if (size <= Math.max(128, targetSamplesPerPixel * 0.5)) {
        chosenBucket = size;
      }
    }

    let bucketMap = store.get(key);
    if (!bucketMap) {
      bucketMap = new Map();
      store.set(key, bucketMap);
    }

    const existing = bucketMap.get(chosenBucket);
    if (existing) return existing;

    const computed = this.computePeaks(buffer, chosenBucket);
    bucketMap.set(chosenBucket, computed);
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

  // Phase 5：ストレッチ済みAudioBufferのキャッシュ取得/登録（LRU風に上限管理）
  getStretchedBuffer(cacheKey: string): AudioBuffer | null {
    const found = this.stretchedCache.get(cacheKey);
    if (!found) return null;
    // 参照されたキーを最新へ移動
    this.stretchedCache.delete(cacheKey);
    this.stretchedCache.set(cacheKey, found);
    return found;
  }

  setStretchedBuffer(cacheKey: string, buffer: AudioBuffer): void {
    if (this.stretchedCache.has(cacheKey)) {
      this.stretchedCache.delete(cacheKey);
    }
    this.stretchedCache.set(cacheKey, buffer);
    this.stretchedPeakCache.delete(cacheKey);

    while (this.stretchedCache.size > MAX_STRETCHED_CACHE_ENTRIES) {
      const oldestKey = this.stretchedCache.keys().next().value;
      if (!oldestKey) break;
      this.stretchedCache.delete(oldestKey);
      this.stretchedPeakCache.delete(oldestKey);
    }
  }

  clear(): void {
    this.entries.clear();
    this.stretchedCache.clear();
    this.peakCache.clear();
    this.stretchedPeakCache.clear();
  }
}

export const audioBufferCache = new AudioBufferCache();