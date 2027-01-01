import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MUSIC_SESSION,
  MUSIC_SESSION_STORAGE_KEY,
  MUSIC_SESSION_STORAGE_VERSION,
  createMusicSessionStorage,
  normalizeMusicSession,
} from './musicSessionStorage';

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

function createScheduler() {
  let nextHandle = 1;
  const timers = new Map<number, () => void>();
  return {
    timers,
    setTimeoutFn: (handler: () => void) => {
      const handle = nextHandle++;
      timers.set(handle, handler);
      return handle;
    },
    clearTimeoutFn: (handle: number) => {
      timers.delete(handle);
    },
    runAll() {
      for (const [handle, handler] of [...timers]) {
        timers.delete(handle);
        handler();
      }
    },
  };
}

describe('createMusicSessionStorage', () => {
  it('enregistre et recharge une session versionnée', () => {
    const storage = makeStorage();
    const session = createMusicSessionStorage({ storage });
    session.save({
      currentTrackId: 'track-1',
      positionSeconds: 12.5,
      volume: 0.6,
      muted: true,
      shuffle: true,
      repeat: 'all',
    });
    const raw = JSON.parse(storage.getItem(MUSIC_SESSION_STORAGE_KEY)!);
    expect(raw.version).toBe(MUSIC_SESSION_STORAGE_VERSION);
    expect(raw.state.currentTrackId).toBe('track-1');

    expect(session.load()).toEqual({
      currentTrackId: 'track-1',
      positionSeconds: 12.5,
      volume: 0.6,
      muted: true,
      shuffle: true,
      repeat: 'all',
    });
  });

  it('normalise les valeurs hors bornes et types inattendus', () => {
    expect(
      normalizeMusicSession({
        currentTrackId: '  ',
        positionSeconds: -4,
        volume: 8,
        muted: 'oui',
        shuffle: 1,
        repeat: 'bidon',
      }),
    ).toEqual({
      currentTrackId: null,
      positionSeconds: 0,
      volume: 1,
      muted: false,
      shuffle: false,
      repeat: 'off',
    });
    expect(normalizeMusicSession(null)).toBeNull();
    expect(normalizeMusicSession([])).toBeNull();
    expect(
      normalizeMusicSession({
        currentTrackId: 'ok',
        positionSeconds: Number.POSITIVE_INFINITY,
        volume: -2,
        repeat: 'one',
      }),
    ).toEqual({
      currentTrackId: 'ok',
      positionSeconds: 0,
      volume: 0,
      muted: false,
      shuffle: false,
      repeat: 'one',
    });
  });

  it('diffère les écritures répétées puis les vide au flush', () => {
    const storage = makeStorage();
    let now = 0;
    const scheduler = createScheduler();
    const session = createMusicSessionStorage({
      storage,
      throttleMs: 1000,
      now: () => now,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
    });
    const state = { ...DEFAULT_MUSIC_SESSION, currentTrackId: 'a' };

    session.save({ ...state, positionSeconds: 1 });
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"positionSeconds":1');

    now = 100;
    session.save({ ...state, positionSeconds: 2 });
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"positionSeconds":1');
    expect(scheduler.timers.size).toBe(1);

    session.save({ ...state, positionSeconds: 3 });
    expect(scheduler.timers.size).toBe(1);

    session.flush();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"positionSeconds":3');
    expect(scheduler.timers.size).toBe(0);

    now = 1500;
    session.save({ ...state, positionSeconds: 4 });
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"positionSeconds":4');
  });

  it('exécute l’écriture différée à l’échéance du minuteur', () => {
    const storage = makeStorage();
    const now = 0;
    const scheduler = createScheduler();
    const session = createMusicSessionStorage({
      storage,
      throttleMs: 1000,
      now: () => now,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
    });
    session.save({ ...DEFAULT_MUSIC_SESSION, currentTrackId: 'a' });
    session.save({ ...DEFAULT_MUSIC_SESSION, currentTrackId: 'b' });
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"currentTrackId":"a"');
    scheduler.runAll();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"currentTrackId":"b"');
  });

  it('supprime silencieusement les données corrompues ou de version inconnue', () => {
    const storage = makeStorage();
    const session = createMusicSessionStorage({ storage });

    storage.setItem(MUSIC_SESSION_STORAGE_KEY, '{oops');
    expect(session.load()).toBeNull();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toBeNull();

    storage.setItem(MUSIC_SESSION_STORAGE_KEY, JSON.stringify({ version: 2, state: {} }));
    expect(session.load()).toBeNull();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toBeNull();

    storage.setItem(MUSIC_SESSION_STORAGE_KEY, JSON.stringify({ version: 1, state: null }));
    expect(session.load()).toBeNull();

    storage.setItem(MUSIC_SESSION_STORAGE_KEY, '[]');
    expect(session.load()).toBeNull();
  });

  it('efface la clé, annule le minuteur et tolère un stockage indisponible', () => {
    const storage = makeStorage();
    const scheduler = createScheduler();
    const session = createMusicSessionStorage({
      storage,
      throttleMs: 1000,
      now: () => 0,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
    });
    session.save({ ...DEFAULT_MUSIC_SESSION });
    session.save({ ...DEFAULT_MUSIC_SESSION, positionSeconds: 5 });
    session.clear();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toBeNull();
    expect(scheduler.timers.size).toBe(0);

    const brokenStorage = {
      ...makeStorage(),
      getItem: vi.fn(() => {
        throw new Error('blocked');
      }),
      setItem: vi.fn(() => {
        throw new Error('quota');
      }),
      removeItem: vi.fn(() => {
        throw new Error('blocked');
      }),
      clear: vi.fn(),
      key: vi.fn(() => null),
      get length() {
        return 0;
      },
    } as Storage;
    const broken = createMusicSessionStorage({ storage: brokenStorage });
    expect(broken.load()).toBeNull();
    expect(() => broken.save({ ...DEFAULT_MUSIC_SESSION })).not.toThrow();
    expect(() => broken.clear()).not.toThrow();

    const noStorage = createMusicSessionStorage({ storage: null });
    expect(noStorage.load()).toBeNull();
    expect(() => noStorage.save({ ...DEFAULT_MUSIC_SESSION })).not.toThrow();
    expect(() => noStorage.flush()).not.toThrow();
  });

  it('vide la session en attente lors du dispose', () => {
    const storage = makeStorage();
    const scheduler = createScheduler();
    const session = createMusicSessionStorage({
      storage,
      throttleMs: 1000,
      now: () => 0,
      setTimeoutFn: scheduler.setTimeoutFn,
      clearTimeoutFn: scheduler.clearTimeoutFn,
    });
    session.save({ ...DEFAULT_MUSIC_SESSION, currentTrackId: 'a' });
    session.save({ ...DEFAULT_MUSIC_SESSION, currentTrackId: 'b' });
    session.dispose();
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"currentTrackId":"b"');
    session.save({ ...DEFAULT_MUSIC_SESSION, currentTrackId: 'c' });
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toContain('"currentTrackId":"b"');
  });
});
