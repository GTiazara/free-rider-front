import { describe, expect, it, vi } from 'vitest';
import type { RouteDestination, RouteOption } from '@/types/routing';
import {
  createNavigationStorage,
  NAVIGATION_STORAGE_KEY,
  NAVIGATION_STORAGE_VERSION,
  type NavigationSnapshot,
} from './navigationStorage';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  failOnSet = false;
  failOnGet = false;
  failOnRemove = false;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    if (this.failOnGet) throw new Error('getItem unavailable');
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    if (this.failOnRemove) throw new Error('removeItem unavailable');
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.failOnSet) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }
}

function createScheduler() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, { callback: () => void; at: number }>();
  return {
    now: () => now,
    setTimeoutFn: (callback: () => void, timeout: number) => {
      const id = nextId;
      nextId += 1;
      tasks.set(id, { callback, at: now + timeout });
      return id;
    },
    clearTimeoutFn: (id: number) => {
      tasks.delete(id);
    },
    advance(ms: number) {
      now += ms;
      let ran = true;
      while (ran) {
        ran = false;
        for (const [id, task] of Array.from(tasks.entries())) {
          if (task.at <= now) {
            tasks.delete(id);
            task.callback();
            ran = true;
          }
        }
      }
    },
    pendingCount: () => tasks.size,
  };
}

const destination: RouteDestination = {
  id: 'photon:N:1',
  label: 'Place Bellecour',
  subtitle: '69002 Lyon, France',
  coords: { lat: 45.7575, lon: 4.8322 },
};

const route: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 1234,
  durationSeconds: 90,
  geometry: [
    { lat: 45.76, lon: 4.83 },
    { lat: 45.7575, lon: 4.8322 },
  ],
  steps: [
    {
      index: 0,
      instruction: 'Continuez tout droit',
      verbalInstruction: 'Continuez tout droit',
      distanceMeters: 1234,
      durationSeconds: 90,
      geometryIndex: 0,
      endGeometryIndex: 1,
      streetNames: ['Rue de la République'],
      maneuverType: 1,
      roundaboutExitCount: null,
      lanes: [],
      speedLimitKmh: 50,
    },
  ],
};

function makeSnapshot(overrides: Partial<NavigationSnapshot> = {}): NavigationSnapshot {
  return {
    status: 'navigating',
    route,
    destination,
    context: {
      profile: 'car',
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
      traffic: true,
    },
    position: { lat: 45.759, lon: 4.831 },
    heading: 20,
    speedMetersPerSecond: 12.5,
    accuracyMeters: 6,
    voiceEnabled: false,
    rerouteCount: 2,
    ...overrides,
  };
}

function setup(options: { storage?: MemoryStorage; throttleMs?: number; ttlMs?: number } = {}) {
  const storage = options.storage ?? new MemoryStorage();
  const scheduler = createScheduler();
  const navigationStorage = createNavigationStorage({
    storage,
    throttleMs: options.throttleMs ?? 1000,
    ttlMs: options.ttlMs ?? 60_000,
    now: scheduler.now,
    setTimeoutFn: scheduler.setTimeoutFn,
    clearTimeoutFn: scheduler.clearTimeoutFn,
  });
  return { storage, scheduler, navigationStorage };
}

describe('createNavigationStorage', () => {
  it('enregistre et restaure un instantané complet', () => {
    const { navigationStorage, storage } = setup({ throttleMs: 0 });
    const snapshot = makeSnapshot();
    navigationStorage.save(snapshot, 1000);

    const raw = storage.getItem(NAVIGATION_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toMatchObject({
      version: NAVIGATION_STORAGE_VERSION,
      savedAt: 1000,
    });

    expect(navigationStorage.load(1000)).toEqual(snapshot);
    expect(navigationStorage.load(60_000)).toEqual(snapshot);
  });

  it('respecte la limitation de débit et n’écrit que le dernier état différé', () => {
    const { navigationStorage, storage, scheduler } = setup({ throttleMs: 1000 });
    scheduler.advance(1000);

    const first = makeSnapshot({ rerouteCount: 1 });
    navigationStorage.save(first, scheduler.now());
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(1);

    scheduler.advance(200);
    navigationStorage.save(makeSnapshot({ rerouteCount: 2 }), scheduler.now());
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(1);
    expect(scheduler.pendingCount()).toBe(1);

    scheduler.advance(100);
    navigationStorage.save(makeSnapshot({ rerouteCount: 3 }), scheduler.now());
    expect(scheduler.pendingCount()).toBe(1);

    scheduler.advance(800);
    expect(scheduler.pendingCount()).toBe(0);
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(3);

    scheduler.advance(1000);
    navigationStorage.save(makeSnapshot({ rerouteCount: 4 }), scheduler.now());
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(4);
    expect(scheduler.pendingCount()).toBe(0);
  });

  it('flush force l’écriture immédiate de l’état en attente', () => {
    const { navigationStorage, scheduler } = setup({ throttleMs: 1000 });
    scheduler.advance(1000);
    navigationStorage.save(makeSnapshot({ rerouteCount: 1 }), scheduler.now());
    scheduler.advance(100);
    navigationStorage.save(makeSnapshot({ rerouteCount: 7 }), scheduler.now());

    navigationStorage.flush();
    expect(scheduler.pendingCount()).toBe(0);
    const stored = navigationStorage.load(scheduler.now());
    expect(stored?.rerouteCount).toBe(7);

    scheduler.advance(2000);
    expect(navigationStorage.load(scheduler.now())?.rerouteCount).toBe(7);
  });

  it('clear supprime la clé et annule une écriture différée', () => {
    const { navigationStorage, storage, scheduler } = setup({ throttleMs: 1000 });
    scheduler.advance(1000);
    navigationStorage.save(makeSnapshot({ rerouteCount: 1 }), scheduler.now());
    scheduler.advance(100);
    navigationStorage.save(makeSnapshot({ rerouteCount: 2 }), scheduler.now());
    expect(scheduler.pendingCount()).toBe(1);

    navigationStorage.clear();
    expect(storage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
    expect(scheduler.pendingCount()).toBe(0);
    scheduler.advance(2000);
    expect(storage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
    expect(navigationStorage.load(scheduler.now())).toBeNull();
  });

  it('dispose écrit l’état en attente sans effacer la navigation', () => {
    const { navigationStorage, storage, scheduler } = setup({ throttleMs: 1000 });
    scheduler.advance(1000);
    navigationStorage.save(makeSnapshot({ rerouteCount: 1 }), scheduler.now());
    scheduler.advance(100);
    navigationStorage.save(makeSnapshot({ rerouteCount: 5 }), scheduler.now());

    navigationStorage.dispose();
    expect(scheduler.pendingCount()).toBe(0);
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(5);

    navigationStorage.save(makeSnapshot({ rerouteCount: 9 }), scheduler.now() + 5000);
    expect(JSON.parse(storage.getItem(NAVIGATION_STORAGE_KEY)!).state.rerouteCount).toBe(5);
  });

  it('expire après le TTL et rejette une horloge trop en avance', () => {
    const { navigationStorage, storage } = setup({ throttleMs: 0, ttlMs: 1000 });
    navigationStorage.save(makeSnapshot(), 1000);
    expect(navigationStorage.load(2000)).not.toBeNull();
    expect(navigationStorage.load(2001)).toBeNull();
    expect(storage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();

    const skew = setup({ throttleMs: 0, ttlMs: 120_000 });
    skew.navigationStorage.save(makeSnapshot(), 1000);
    expect(skew.navigationStorage.load(1000 + 60_000)).not.toBeNull();
    expect(skew.navigationStorage.load(1000 - 60_001)).toBeNull();
    expect(skew.storage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
  });

  it('nettoie un contenu corrompu, une version inconnue ou un état invalide', () => {
    const { navigationStorage, storage } = setup({ throttleMs: 0 });
    const now = 1000;

    const invalidPayloads = [
      'not-json',
      '[]',
      'null',
      JSON.stringify({ version: 2, savedAt: now, state: makeSnapshot() }),
      JSON.stringify({ version: 1, savedAt: 'bad', state: makeSnapshot() }),
      JSON.stringify({ version: 1, savedAt: now, state: null }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), status: 'idle' },
      }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), route: { ...route, geometry: [] } },
      }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), route: { ...route, profile: 'truck' } },
      }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), destination: { ...destination, label: '' } },
      }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), context: { profile: 'truck', avoid: {}, traffic: false } },
      }),
      JSON.stringify({
        version: 1,
        savedAt: now,
        state: { ...makeSnapshot(), context: null },
      }),
    ];

    for (const payload of invalidPayloads) {
      storage.setItem(NAVIGATION_STORAGE_KEY, payload);
      expect(navigationStorage.load(now)).toBeNull();
      expect(storage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
    }
  });

  it('normalise défensivement les champs restaurés', () => {
    const { navigationStorage, storage } = setup({ throttleMs: 0 });
    const rawState = {
      status: 'recalculating',
      route: {
        ...route,
        steps: [{ ...route.steps![0], speedLimitKmh: 999 }, { instruction: '   ' }],
      },
      destination,
      context: { profile: 'bicycle', avoid: { avoidHighways: 'yes' }, traffic: true },
      position: { lat: 999, lon: 4.83 },
      heading: -5,
      speedMetersPerSecond: 'fast',
      accuracyMeters: null,
      voiceEnabled: undefined,
      rerouteCount: -3,
    };
    storage.setItem(
      NAVIGATION_STORAGE_KEY,
      JSON.stringify({ version: 1, savedAt: 1000, state: rawState }),
    );

    const loaded = navigationStorage.load(1000);
    expect(loaded).not.toBeNull();
    expect(loaded?.status).toBe('recalculating');
    expect(loaded?.route.steps).toHaveLength(1);
    expect(loaded?.route.steps?.[0].speedLimitKmh).toBeNull();
    expect(loaded?.context).toEqual({
      profile: 'bicycle',
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
      traffic: true,
    });
    expect(loaded?.position).toBeNull();
    expect(loaded?.heading).toBeNull();
    expect(loaded?.speedMetersPerSecond).toBeNull();
    expect(loaded?.accuracyMeters).toBeNull();
    expect(loaded?.voiceEnabled).toBe(true);
    expect(loaded?.rerouteCount).toBe(0);
  });

  it('reste silencieux si le stockage est indisponible, plein ou refusé', () => {
    const failing = new MemoryStorage();
    const { navigationStorage, scheduler } = setup({ storage: failing, throttleMs: 0 });
    failing.failOnSet = true;
    expect(() => navigationStorage.save(makeSnapshot(), 1000)).not.toThrow();
    expect(navigationStorage.load(1000)).toBeNull();

    failing.failOnSet = false;
    navigationStorage.save(makeSnapshot(), 1000);
    expect(navigationStorage.load(1000)).not.toBeNull();
    failing.failOnGet = true;
    expect(navigationStorage.load(1000)).toBeNull();
    failing.failOnGet = false;

    failing.failOnRemove = true;
    expect(() => navigationStorage.clear()).not.toThrow();
    failing.setItem(NAVIGATION_STORAGE_KEY, 'corrompu');
    expect(navigationStorage.load(1000)).toBeNull();
    expect(() => navigationStorage.dispose()).not.toThrow();

    const schedulerNoop = createScheduler();
    const withoutStorage = createNavigationStorage({
      storage: null,
      throttleMs: 0,
      now: () => 1000,
      setTimeoutFn: schedulerNoop.setTimeoutFn,
      clearTimeoutFn: schedulerNoop.clearTimeoutFn,
    });
    expect(() => withoutStorage.save(makeSnapshot(), 1000)).not.toThrow();
    expect(withoutStorage.load(1000)).toBeNull();
    expect(() => withoutStorage.flush()).not.toThrow();
    expect(() => withoutStorage.clear()).not.toThrow();
    expect(() => withoutStorage.dispose()).not.toThrow();
    scheduler.advance(0);
  });

  it('utilise localStorage par défaut quand aucun stockage n’est fourni', () => {
    window.localStorage.clear();
    const navigationStorage = createNavigationStorage({ throttleMs: 0 });
    navigationStorage.save(makeSnapshot(), Date.now());
    expect(window.localStorage.getItem(NAVIGATION_STORAGE_KEY)).not.toBeNull();
    expect(navigationStorage.load(Date.now())?.route.id).toBe('primary');
    navigationStorage.clear();
    expect(window.localStorage.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      expect(() => navigationStorage.save(makeSnapshot(), Date.now())).not.toThrow();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
