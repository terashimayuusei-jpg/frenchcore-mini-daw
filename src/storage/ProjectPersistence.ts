import type { RemixProject } from '../types/project';

const DB_NAME = 'frenchcore-mini-daw-db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_AUDIO_FILES = 'audioFiles';
const AUTOSAVE_KEY = 'current';

export interface PersistedAudioRecord {
  fileId: string;
  fileName: string;
  rawArrayBuffer: ArrayBuffer;
  savedAt: number;
}

interface PersistedProjectRecord {
  id: string;
  project: RemixProject;
  updatedAt: number;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO_FILES)) {
        db.createObjectStore(STORE_AUDIO_FILES, { keyPath: 'fileId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToDB(project: RemixProject): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    const record: PersistedProjectRecord = {
      id: AUTOSAVE_KEY,
      project,
      updatedAt: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadProjectFromDB(): Promise<RemixProject | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const store = tx.objectStore(STORE_PROJECTS);
    const req = store.get(AUTOSAVE_KEY);
    req.onsuccess = () => {
      const result = req.result as PersistedProjectRecord | undefined;
      db.close();
      resolve(result?.project ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveAudioFileToDB(
  fileId: string,
  fileName: string,
  rawArrayBuffer: ArrayBuffer
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO_FILES, 'readwrite');
    const store = tx.objectStore(STORE_AUDIO_FILES);
    const record: PersistedAudioRecord = {
      fileId,
      fileName,
      rawArrayBuffer,
      savedAt: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadAllAudioFilesFromDB(): Promise<PersistedAudioRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO_FILES, 'readonly');
    const store = tx.objectStore(STORE_AUDIO_FILES);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      resolve((req.result as PersistedAudioRecord[]) ?? []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function clearAllPersistenceData(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_AUDIO_FILES], 'readwrite');
    tx.objectStore(STORE_PROJECTS).clear();
    tx.objectStore(STORE_AUDIO_FILES).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * RemixProject を JSON ファイルとしてダウンロード
 */
export function downloadProjectJson(project: RemixProject): void {
  const json = JSON.stringify(project, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const safeName = (project.name || 'frenchcore-project')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * インポートされた JSON テキストをバリデーションして RemixProject に変換
 */
export function parseImportedProjectJson(rawText: string): RemixProject {
  const parsed: unknown = JSON.parse(rawText);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('JSONの形式が不正です。');
  }

  const candidate = (
    'project' in parsed && typeof (parsed as { project?: unknown }).project === 'object'
      ? (parsed as { project: unknown }).project
      : parsed
  ) as Partial<RemixProject>;

  if (
    typeof candidate.bpm !== 'number' ||
    !Array.isArray(candidate.stemTracks) ||
    !candidate.kickTrack ||
    !candidate.master
  ) {
    throw new Error('RemixProject として必要なフィールドが不足しています。');
  }

  return candidate as RemixProject;
}