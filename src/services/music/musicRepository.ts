import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import type { MusicTrack, StoredMusicTrack } from '@/types/music';
import { base64ToBlob, blobToBase64 } from '@/utils/base64';

export interface MusicRepository {
  readonly persistent: boolean;
  loadAll(): Promise<StoredMusicTrack[]>;
  save(entry: StoredMusicTrack): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

interface StoredTrackRecord {
  id: string;
  track: MusicTrack;
  audio: Blob | null;
}

export class MemoryMusicRepository implements MusicRepository {
  readonly persistent = false;
  private readonly entries = new Map<string, StoredMusicTrack>();

  async loadAll(): Promise<StoredMusicTrack[]> {
    return [...this.entries.values()].map(entry => ({
      track: { ...entry.track },
      audio: entry.audio,
    }));
  }

  async save(entry: StoredMusicTrack): Promise<void> {
    this.entries.set(entry.track.id, {
      track: { ...entry.track },
      audio: entry.audio,
    });
  }

  async remove(id: string): Promise<void> {
    this.entries.delete(id);
  }

  async clear(): Promise<void> {
    this.entries.clear();
  }
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export interface IndexedDbRepositoryOptions {
  indexedDB?: IDBFactory | null;
  databaseName?: string;
  storeName?: string;
}

export class IndexedDbMusicRepository implements MusicRepository {
  private readonly factory: IDBFactory | null;
  private readonly databaseName: string;
  private readonly storeName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private fallback: MemoryMusicRepository | null = null;

  constructor(options: IndexedDbRepositoryOptions = {}) {
    const factory =
      options.indexedDB !== undefined
        ? options.indexedDB
        : typeof indexedDB !== 'undefined'
          ? indexedDB
          : null;
    this.factory = factory;
    this.databaseName = options.databaseName ?? 'logposemap-music';
    this.storeName = options.storeName ?? 'tracks';
  }

  get persistent(): boolean {
    return this.fallback === null && this.factory !== null;
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB unavailable'));
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        let request: IDBOpenDBRequest;
        try {
          request = this.factory!.open(this.databaseName, 1);
        } catch (error) {
          reject(error);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
        request.onblocked = () => reject(new Error('IndexedDB open blocked'));
      });
    }
    return this.dbPromise;
  }

  private async withDatabase<T>(
    operation: (db: IDBDatabase) => Promise<T>,
    fallbackOperation: (memory: MemoryMusicRepository) => Promise<T>,
  ): Promise<T> {
    if (this.fallback) return fallbackOperation(this.fallback);
    let db: IDBDatabase;
    try {
      db = await this.openDatabase();
    } catch {
      this.fallback = new MemoryMusicRepository();
      return fallbackOperation(this.fallback);
    }
    return operation(db);
  }

  async loadAll(): Promise<StoredMusicTrack[]> {
    return this.withDatabase(
      async db => {
        try {
          const transaction = db.transaction(this.storeName, 'readonly');
          const store = transaction.objectStore(this.storeName);
          const records = (await requestToPromise(store.getAll())) as StoredTrackRecord[];
          return records
            .filter(record => record && record.track && typeof record.track.id === 'string')
            .map(record => ({
              track: { ...record.track },
              audio: record.audio instanceof Blob ? record.audio : null,
            }));
        } catch {
          this.fallback = new MemoryMusicRepository();
          return [];
        }
      },
      memory => memory.loadAll(),
    );
  }

  async save(entry: StoredMusicTrack): Promise<void> {
    if (!entry.audio) throw new Error('Audio blob required');
    return this.withDatabase(
      async db => {
        const transaction = db.transaction(this.storeName, 'readwrite');
        const record: StoredTrackRecord = {
          id: entry.track.id,
          track: { ...entry.track },
          audio: entry.audio,
        };
        transaction.objectStore(this.storeName).put(record);
        await transactionDone(transaction);
      },
      memory => memory.save(entry),
    );
  }

  async remove(id: string): Promise<void> {
    return this.withDatabase(
      async db => {
        const transaction = db.transaction(this.storeName, 'readwrite');
        transaction.objectStore(this.storeName).delete(id);
        await transactionDone(transaction);
      },
      memory => memory.remove(id),
    );
  }

  async clear(): Promise<void> {
    return this.withDatabase(
      async db => {
        const transaction = db.transaction(this.storeName, 'readwrite');
        transaction.objectStore(this.storeName).clear();
        await transactionDone(transaction);
      },
      memory => memory.clear(),
    );
  }
}

export interface NativeFilesystemAdapter {
  writeFile(options: {
    path: string;
    data: string;
    directory: Directory;
    recursive?: boolean;
  }): Promise<unknown>;
  readFile(options: { path: string; directory: Directory }): Promise<{ data: string | Blob }>;
  deleteFile(options: { path: string; directory: Directory }): Promise<void>;
  mkdir(options: { path: string; directory: Directory; recursive?: boolean }): Promise<unknown>;
  rmdir(options: { path: string; directory: Directory; recursive?: boolean }): Promise<void>;
  readdir(options: {
    path: string;
    directory: Directory;
  }): Promise<{ files: Array<{ name: string; type?: string }> }>;
}

export const NATIVE_MUSIC_STORAGE_KEY = 'logposemap.music.library.v1';
export const NATIVE_MUSIC_DIRECTORY = 'music-library';

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function isMusicTrack(value: unknown): value is MusicTrack {
  if (typeof value !== 'object' || value === null) return false;
  const track = value as Record<string, unknown>;
  return (
    typeof track.id === 'string' &&
    typeof track.fileName === 'string' &&
    typeof track.title === 'string' &&
    typeof track.fingerprint === 'string'
  );
}

export interface CapacitorFilesystemRepositoryOptions {
  filesystem?: NativeFilesystemAdapter;
  storage?: Storage | null;
  storageKey?: string;
}

export class CapacitorFilesystemMusicRepository implements MusicRepository {
  readonly persistent = true;
  private readonly filesystem: NativeFilesystemAdapter;
  private readonly storage: Storage | null;
  private readonly storageKey: string;

  constructor(options: CapacitorFilesystemRepositoryOptions = {}) {
    this.filesystem = options.filesystem ?? (Filesystem as unknown as NativeFilesystemAdapter);
    this.storage =
      options.storage === undefined ? getDefaultStorage() : options.storage;
    this.storageKey = options.storageKey ?? NATIVE_MUSIC_STORAGE_KEY;
  }

  private pathFor(id: string): string {
    return `${NATIVE_MUSIC_DIRECTORY}/${encodeURIComponent(id)}.bin`;
  }

  private readMetadata(): MusicTrack[] {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { version?: number; tracks?: unknown };
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tracks)) return [];
      return parsed.tracks.filter(isMusicTrack).map(track => ({ ...track }));
    } catch {
      return [];
    }
  }

  private writeMetadata(tracks: MusicTrack[]): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(
        this.storageKey,
        JSON.stringify({ version: 1, tracks }),
      );
    } catch {
      // Stockage de métadonnées indisponible : l'audio vient d'être écrit localement.
    }
  }

  async loadAll(): Promise<StoredMusicTrack[]> {
    const tracks = this.readMetadata();
    const entries: StoredMusicTrack[] = [];
    for (const track of tracks) {
      try {
        const result = await this.filesystem.readFile({
          path: this.pathFor(track.id),
          directory: Directory.Data,
        });
        let audio: Blob | null;
        if (result.data instanceof Blob) {
          audio = result.data;
        } else if (typeof result.data === 'string' && result.data.length > 0) {
          audio = base64ToBlob(result.data, track.mimeType);
        } else {
          audio = null;
        }
        if (!audio) {
          entries.push({ track: { ...track, missing: true }, audio: null });
        } else {
          const { missing: _missing, ...rest } = track;
          entries.push({ track: rest, audio });
        }
      } catch {
        entries.push({ track: { ...track, missing: true }, audio: null });
      }
    }
    return entries;
  }

  async save(entry: StoredMusicTrack): Promise<void> {
    if (!entry.audio) throw new Error('Audio blob required');
    const base64 = await blobToBase64(entry.audio);
    try {
      await this.filesystem.mkdir({
        path: NATIVE_MUSIC_DIRECTORY,
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // Le dossier peut déjà exister.
    }
    await this.filesystem.writeFile({
      path: this.pathFor(entry.track.id),
      data: base64,
      directory: Directory.Data,
      recursive: true,
    });
    const tracks = this.readMetadata().filter(track => track.id !== entry.track.id);
    tracks.push({ ...entry.track });
    this.writeMetadata(tracks);
  }

  async remove(id: string): Promise<void> {
    try {
      await this.filesystem.deleteFile({
        path: this.pathFor(id),
        directory: Directory.Data,
      });
    } catch {
      // Le fichier est déjà absent : on retire quand même les métadonnées.
    }
    this.writeMetadata(this.readMetadata().filter(track => track.id !== id));
  }

  async clear(): Promise<void> {
    this.writeMetadata([]);
    try {
      await this.filesystem.rmdir({
        path: NATIVE_MUSIC_DIRECTORY,
        directory: Directory.Data,
        recursive: true,
      });
      return;
    } catch {
      // Repli : suppression fichier par fichier.
    }
    try {
      const listing = await this.filesystem.readdir({
        path: NATIVE_MUSIC_DIRECTORY,
        directory: Directory.Data,
      });
      for (const file of listing.files) {
        try {
          await this.filesystem.deleteFile({
            path: `${NATIVE_MUSIC_DIRECTORY}/${file.name}`,
            directory: Directory.Data,
          });
        } catch {
          // Ignorer un fichier déjà disparu.
        }
      }
    } catch {
      // Dossier absent ou stockage déjà vide.
    }
  }
}

export interface CreateMusicRepositoryOptions {
  native?: boolean;
  indexedDB?: IDBFactory | null;
  filesystem?: NativeFilesystemAdapter;
  storage?: Storage | null;
}

export function createMusicRepository(
  options: CreateMusicRepositoryOptions = {},
): MusicRepository {
  const isNative = options.native ?? Capacitor.isNativePlatform();
  if (isNative) {
    return new CapacitorFilesystemMusicRepository({
      filesystem: options.filesystem,
      storage: options.storage,
    });
  }
  if (options.indexedDB !== undefined) {
    return options.indexedDB
      ? new IndexedDbMusicRepository({ indexedDB: options.indexedDB })
      : new MemoryMusicRepository();
  }
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbMusicRepository();
  }
  return new MemoryMusicRepository();
}
