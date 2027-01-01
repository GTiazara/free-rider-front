import { describe, expect, it } from 'vitest';
import { Directory } from '@capacitor/filesystem';
import type { MusicTrack } from '@/types/music';
import {
  base64ToBlob,
  base64ToBytes,
  blobToArrayBuffer,
  blobToBase64,
  bytesToBase64,
} from '@/utils/base64';
import {
  CapacitorFilesystemMusicRepository,
  IndexedDbMusicRepository,
  MemoryMusicRepository,
  NATIVE_MUSIC_STORAGE_KEY,
  createMusicRepository,
  type NativeFilesystemAdapter,
} from './musicRepository';

function makeTrack(id: string, overrides: Partial<MusicTrack> = {}): MusicTrack {
  return {
    id,
    fingerprint: `fp-${id}`,
    title: `Titre ${id}`,
    artist: 'Artiste',
    album: 'Album',
    durationSeconds: 12,
    artworkDataUrl: null,
    fileName: `${id}.wav`,
    mimeType: 'audio/wav',
    fileSize: 4,
    importedAt: 100,
    ...overrides,
  };
}

function makeStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: key => (entries.has(key) ? entries.get(key)! : null),
    key: index => [...entries.keys()][index] ?? null,
    removeItem: key => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, String(value));
    },
  };
}

class FakeIndexedDb {
  readonly databases = new Map<string, Map<string, Map<string, unknown>>>();

  readonly factory = {
    open: (name: string) => {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => {
        let stores = this.databases.get(name);
        const isNew = !stores;
        if (!stores) {
          stores = new Map();
          this.databases.set(name, stores);
        }
        const targetStores = stores;
        const db = {
          objectStoreNames: { contains: (storeName: string) => targetStores.has(storeName) },
          createObjectStore: (storeName: string) => {
            if (!targetStores.has(storeName)) targetStores.set(storeName, new Map());
            return {};
          },
          transaction: (storeName: string) => {
            const store = targetStores.get(storeName)!;
            const transaction: Record<string, unknown> = {};
            const finish = () => queueMicrotask(() => {
              const complete = transaction.oncomplete as (() => void) | undefined;
              complete?.();
            });
            const objectStore = {
              getAll: () => {
                const req: Record<string, unknown> = {};
                queueMicrotask(() => {
                  req.result = [...store.values()];
                  const success = req.onsuccess as (() => void) | undefined;
                  success?.();
                });
                return req;
              },
              put: (record: { id: string }) => {
                const req: Record<string, unknown> = {};
                queueMicrotask(() => {
                  store.set(record.id, record);
                  const success = req.onsuccess as (() => void) | undefined;
                  success?.();
                  finish();
                });
                return req;
              },
              delete: (id: string) => {
                const req: Record<string, unknown> = {};
                queueMicrotask(() => {
                  store.delete(id);
                  const success = req.onsuccess as (() => void) | undefined;
                  success?.();
                  finish();
                });
                return req;
              },
              clear: () => {
                const req: Record<string, unknown> = {};
                queueMicrotask(() => {
                  store.clear();
                  const success = req.onsuccess as (() => void) | undefined;
                  success?.();
                  finish();
                });
                return req;
              },
            };
            transaction.objectStore = () => objectStore;
            return transaction;
          },
        };
        request.result = db;
        if (isNew) (request.onupgradeneeded as (() => void) | undefined)?.();
        (request.onsuccess as (() => void) | undefined)?.();
      });
      return request;
    },
  } as unknown as IDBFactory;
}

function createFakeFilesystem() {
  const files = new Map<string, string>();
  const directories = new Set<string>();
  const adapter: NativeFilesystemAdapter = {
    writeFile: async ({ path, data }) => {
      files.set(path, data);
      return {};
    },
    readFile: async ({ path }) => {
      if (!files.has(path)) throw new Error('not found');
      return { data: files.get(path)! };
    },
    deleteFile: async ({ path }) => {
      if (!files.has(path)) throw new Error('not found');
      files.delete(path);
    },
    mkdir: async ({ path }) => {
      directories.add(path);
      return {};
    },
    rmdir: async ({ path }) => {
      directories.delete(path);
      for (const key of [...files.keys()]) {
        if (key.startsWith(`${path}/`)) files.delete(key);
      }
    },
    readdir: async ({ path }) => ({
      files: [...files.keys()]
        .filter(key => key.startsWith(`${path}/`))
        .map(key => ({ name: key.slice(path.length + 1) })),
    }),
  };
  return { adapter, files, directories };
}

describe('base64 utils', () => {
  it('convertit octets, blobs et base64 dans les deux sens', async () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 255, 128]);
    const base64 = bytesToBase64(bytes);
    expect([...base64ToBytes(base64)]).toEqual([...bytes]);
    expect([...base64ToBytes(`data:text/plain;base64,${base64}`)]).toEqual([...bytes]);
    expect([...base64ToBytes('')]).toEqual([]);
    const blob = base64ToBlob(base64, 'audio/wav');
    expect(blob.type).toBe('audio/wav');
    expect([...new Uint8Array(await blobToArrayBuffer(blob))]).toEqual([...bytes]);
    expect(await blobToBase64(blob)).toBe(base64);
  });
});

describe('MemoryMusicRepository', () => {
  it('stocke, liste, supprime et efface les morceaux', async () => {
    const repository = new MemoryMusicRepository();
    expect(repository.persistent).toBe(false);
    const blob = new Blob([Uint8Array.from([1, 2, 3])]);
    await repository.save({ track: makeTrack('a'), audio: blob });
    await repository.save({ track: makeTrack('b'), audio: blob });
    const all = await repository.loadAll();
    expect(all.map(entry => entry.track.id).sort()).toEqual(['a', 'b']);
    expect(all[0].audio).toBeInstanceOf(Blob);
    await repository.remove('a');
    expect((await repository.loadAll()).map(entry => entry.track.id)).toEqual(['b']);
    await repository.clear();
    expect(await repository.loadAll()).toEqual([]);
    await expect(repository.save({ track: makeTrack('c'), audio: null })).resolves.toBeUndefined();
  });
});

describe('IndexedDbMusicRepository', () => {
  it('persiste un seul enregistrement par morceau et libère les blobs', async () => {
    const fake = new FakeIndexedDb();
    const repository = new IndexedDbMusicRepository({ indexedDB: fake.factory });
    expect(repository.persistent).toBe(true);
    const audioA = new Blob([Uint8Array.from([1, 2, 3])], { type: 'audio/wav' });
    const audioB = new Blob([Uint8Array.from([4, 5])], { type: 'audio/wav' });

    await repository.save({ track: makeTrack('a'), audio: audioA });
    await repository.save({ track: makeTrack('b'), audio: audioB });
    const stored = fake.databases.get('logposemap-music')?.get('tracks');
    expect(stored?.size).toBe(2);

    const loaded = await repository.loadAll();
    expect(loaded.map(entry => entry.track.id).sort()).toEqual(['a', 'b']);
    const entryA = loaded.find(entry => entry.track.id === 'a')!;
    expect(entryA.track.title).toBe('Titre a');
    expect([...new Uint8Array(await blobToArrayBuffer(entryA.audio!))]).toEqual([1, 2, 3]);

    await repository.save({ track: makeTrack('a', { title: 'Titre modifié' }), audio: audioA });
    expect(stored?.size).toBe(2);

    await repository.remove('a');
    expect(stored?.size).toBe(1);
    expect((await repository.loadAll()).map(entry => entry.track.id)).toEqual(['b']);

    await repository.clear();
    expect(stored?.size).toBe(0);
    await expect(repository.save({ track: makeTrack('c'), audio: null })).rejects.toThrow();
  });

  it('replie silencieusement sur la mémoire si IndexedDB échoue', async () => {
    const failingFactory = {
      open: () => {
        const request: Record<string, unknown> = {};
        queueMicrotask(() => {
          (request.onerror as (() => void) | undefined)?.();
        });
        return request;
      },
    } as unknown as IDBFactory;
    const repository = new IndexedDbMusicRepository({ indexedDB: failingFactory });
    await repository.save({
      track: makeTrack('a'),
      audio: new Blob([Uint8Array.from([1])]),
    });
    expect(repository.persistent).toBe(false);
    const loaded = await repository.loadAll();
    expect(loaded.map(entry => entry.track.id)).toEqual(['a']);
  });

  it('reste fonctionnel sans IndexedDB disponible', async () => {
    const repository = new IndexedDbMusicRepository({ indexedDB: null });
    expect(repository.persistent).toBe(false);
    await repository.save({
      track: makeTrack('a'),
      audio: new Blob([Uint8Array.from([9])]),
    });
    expect((await repository.loadAll()).map(entry => entry.track.id)).toEqual(['a']);
    await repository.remove('a');
    await repository.clear();
  });
});

describe('CapacitorFilesystemMusicRepository', () => {
  it('écrit l’audio et les métadonnées locales puis restaure les blobs', async () => {
    const fs = createFakeFilesystem();
    const storage = makeStorage();
    const repository = new CapacitorFilesystemMusicRepository({
      filesystem: fs.adapter,
      storage,
    });
    expect(repository.persistent).toBe(true);
    const bytes = Uint8Array.from([0, 1, 2, 255]);
    const audio = new Blob([bytes], { type: 'audio/wav' });
    await repository.save({ track: makeTrack('id avec espaces'), audio });

    expect([...fs.files.keys()]).toEqual(['music-library/id%20avec%20espaces.bin']);
    const storedMetadata = JSON.parse(storage.getItem(NATIVE_MUSIC_STORAGE_KEY)!);
    expect(storedMetadata.version).toBe(1);
    expect(storedMetadata.tracks).toHaveLength(1);
    expect(storedMetadata.tracks[0].id).toBe('id avec espaces');

    const loaded = await repository.loadAll();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].track.missing).toBeUndefined();
    expect([...new Uint8Array(await blobToArrayBuffer(loaded[0].audio!))]).toEqual([...bytes]);

    await repository.remove('id avec espaces');
    expect(fs.files.size).toBe(0);
    expect(JSON.parse(storage.getItem(NATIVE_MUSIC_STORAGE_KEY)!).tracks).toEqual([]);
  });

  it('signale les fichiers introuvables et tolère des métadonnées invalides', async () => {
    const fs = createFakeFilesystem();
    const storage = makeStorage();
    const repository = new CapacitorFilesystemMusicRepository({
      filesystem: fs.adapter,
      storage,
    });
    await repository.save({
      track: makeTrack('a'),
      audio: new Blob([Uint8Array.from([1, 2])]),
    });
    fs.files.clear();
    const loaded = await repository.loadAll();
    expect(loaded[0].track.missing).toBe(true);
    expect(loaded[0].audio).toBeNull();

    storage.setItem(NATIVE_MUSIC_STORAGE_KEY, '{invalide');
    expect(await repository.loadAll()).toEqual([]);
    storage.setItem(NATIVE_MUSIC_STORAGE_KEY, JSON.stringify({ version: 99, tracks: [] }));
    expect(await repository.loadAll()).toEqual([]);
    storage.setItem(
      NATIVE_MUSIC_STORAGE_KEY,
      JSON.stringify({ version: 1, tracks: [{ id: 3 }, null] }),
    );
    expect(await repository.loadAll()).toEqual([]);
  });

  it('efface le dossier et se replie sur la suppression fichier par fichier', async () => {
    const fs = createFakeFilesystem();
    const storage = makeStorage();
    const repository = new CapacitorFilesystemMusicRepository({
      filesystem: fs.adapter,
      storage,
    });
    await repository.save({
      track: makeTrack('a'),
      audio: new Blob([Uint8Array.from([1])]),
    });
    fs.adapter.rmdir = async () => {
      throw new Error('rmdir unsupported');
    };
    await repository.clear();
    expect(fs.files.size).toBe(0);
    expect(JSON.parse(storage.getItem(NATIVE_MUSIC_STORAGE_KEY)!).tracks).toEqual([]);
  });

  it('fonctionne sans localStorage (stockage de métadonnées vide)', async () => {
    const fs = createFakeFilesystem();
    const repository = new CapacitorFilesystemMusicRepository({
      filesystem: fs.adapter,
      storage: null,
    });
    await repository.save({
      track: makeTrack('a'),
      audio: new Blob([Uint8Array.from([1])]),
    });
    expect(await repository.loadAll()).toEqual([]);
    await expect(repository.remove('a')).resolves.toBeUndefined();
    await expect(repository.clear()).resolves.toBeUndefined();
  });
});

describe('createMusicRepository', () => {
  it('sélectionne l’adaptateur selon la plateforme et IndexedDB', () => {
    const fs = createFakeFilesystem();
    const native = createMusicRepository({
      native: true,
      filesystem: fs.adapter,
      storage: makeStorage(),
    });
    expect(native).toBeInstanceOf(CapacitorFilesystemMusicRepository);

    const memory = createMusicRepository({ native: false, indexedDB: null });
    expect(memory).toBeInstanceOf(MemoryMusicRepository);

    const fake = new FakeIndexedDb();
    const idb = createMusicRepository({ native: false, indexedDB: fake.factory });
    expect(idb).toBeInstanceOf(IndexedDbMusicRepository);
  });

  it('expose le répertoire Data pour le stockage natif', () => {
    expect(Directory.Data).toBe('DATA');
  });
});
