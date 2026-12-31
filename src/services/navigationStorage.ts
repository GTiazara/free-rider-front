import { normalizeRouteOption } from '@/services/routing';
import type { MapCoords } from '@/types/geo';
import {
  ROUTE_AVOID_KEYS,
  ROUTE_PROFILES,
  type NavigationRoutingContext,
  type RouteAvoidOptions,
  type RouteDestination,
  type RouteOption,
  type RouteProfile,
} from '@/types/routing';

export const NAVIGATION_STORAGE_KEY = 'logposemap.navigation.v1';
export const NAVIGATION_STORAGE_VERSION = 1;
export const NAVIGATION_STORAGE_TTL_MS = 12 * 60 * 60 * 1000;
export const NAVIGATION_STORAGE_THROTTLE_MS = 1000;
const MAX_CLOCK_SKEW_MS = 60_000;

export type PersistedNavigationStatus = 'navigating' | 'recalculating';

export interface NavigationSnapshot {
  status: PersistedNavigationStatus;
  route: RouteOption;
  destination: RouteDestination;
  context: NavigationRoutingContext;
  position: MapCoords | null;
  heading: number | null;
  speedMetersPerSecond: number | null;
  accuracyMeters: number | null;
  voiceEnabled: boolean;
  rerouteCount: number;
}

export interface NavigationStorage {
  load(nowMs?: number): NavigationSnapshot | null;
  save(snapshot: NavigationSnapshot, nowMs?: number): void;
  flush(): void;
  clear(): void;
  dispose(): void;
}

export interface CreateNavigationStorageOptions {
  storage?: Storage | null;
  throttleMs?: number;
  ttlMs?: number;
  now?: () => number;
  setTimeoutFn?: (handler: () => void, timeout: number) => number;
  clearTimeoutFn?: (handle: number) => void;
}

interface PersistedEnvelope {
  version: number;
  savedAt: number;
  state: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCoords(value: unknown): value is MapCoords {
  if (!isPlainObject(value)) return false;
  const { lat, lon } = value;
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lon === 'number' &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180
  );
}

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function normalizeDestination(raw: unknown): RouteDestination | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim() === '') return null;
  if (typeof raw.label !== 'string' || raw.label.trim() === '') return null;
  if (!isValidCoords(raw.coords)) return null;
  return {
    id: raw.id,
    label: raw.label,
    subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : null,
    coords: { lat: raw.coords.lat, lon: raw.coords.lon },
  };
}

function normalizeContext(raw: unknown): NavigationRoutingContext | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.profile !== 'string' ||
    !(ROUTE_PROFILES as readonly string[]).includes(raw.profile)
  ) {
    return null;
  }
  const rawAvoid = isPlainObject(raw.avoid) ? raw.avoid : {};
  const avoid = {} as RouteAvoidOptions;
  for (const key of ROUTE_AVOID_KEYS) {
    avoid[key] = rawAvoid[key] === true;
  }
  return {
    profile: raw.profile as RouteProfile,
    avoid,
    traffic: raw.traffic === true,
  };
}

function normalizeCoordinateOrNull(raw: unknown): MapCoords | null {
  return isValidCoords(raw) ? { lat: raw.lat, lon: raw.lon } : null;
}

function normalizeFiniteOrNull(raw: unknown, min = Number.NEGATIVE_INFINITY): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min) return null;
  return raw;
}

function normalizeSnapshot(raw: unknown): NavigationSnapshot | null {
  if (!isPlainObject(raw)) return null;
  if (raw.status !== 'navigating' && raw.status !== 'recalculating') return null;
  const route = normalizeRouteOption(raw.route);
  if (!route) return null;
  const destination = normalizeDestination(raw.destination);
  if (!destination) return null;
  const context = normalizeContext(raw.context);
  if (!context) return null;

  return {
    status: raw.status,
    route,
    destination,
    context,
    position: normalizeCoordinateOrNull(raw.position),
    heading: normalizeFiniteOrNull(raw.heading, 0),
    speedMetersPerSecond: normalizeFiniteOrNull(raw.speedMetersPerSecond, 0),
    accuracyMeters: normalizeFiniteOrNull(raw.accuracyMeters, 0),
    voiceEnabled: raw.voiceEnabled !== false,
    rerouteCount:
      typeof raw.rerouteCount === 'number' &&
      Number.isInteger(raw.rerouteCount) &&
      raw.rerouteCount >= 0
        ? raw.rerouteCount
        : 0,
  };
}

export function createNavigationStorage(
  options: CreateNavigationStorageOptions = {},
): NavigationStorage {
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  const throttleMs = Math.max(0, options.throttleMs ?? NAVIGATION_STORAGE_THROTTLE_MS);
  const ttlMs = Math.max(0, options.ttlMs ?? NAVIGATION_STORAGE_TTL_MS);
  const clock = options.now ?? (() => Date.now());
  const schedule = options.setTimeoutFn ?? ((handler: () => void, timeout: number) => {
    return setTimeout(handler, timeout) as unknown as number;
  });
  const cancel = options.clearTimeoutFn ?? ((handle: number) => {
    clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
  });

  let pending: { raw: string; savedAt: number } | null = null;
  let timer: number | null = null;
  let lastWriteAt = Number.NEGATIVE_INFINITY;
  let disposed = false;

  function removeKey() {
    if (!storage) return;
    try {
      storage.removeItem(NAVIGATION_STORAGE_KEY);
    } catch {
      // Stockage indisponible ou bloqué : la navigation continue sans persistance.
    }
  }

  function writePending() {
    if (!storage || !pending) return;
    const writtenAt = pending.savedAt;
    try {
      storage.setItem(NAVIGATION_STORAGE_KEY, pending.raw);
      lastWriteAt = writtenAt;
    } catch {
      // Quota dépassé ou stockage refusé : on ignore sans interrompre le guidage.
    }
    pending = null;
  }

  function cancelTimer() {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  function flush() {
    cancelTimer();
    writePending();
  }

  function save(snapshot: NavigationSnapshot, nowMs?: number) {
    if (disposed) return;
    const savedAt = nowMs ?? clock();
    const envelope: PersistedEnvelope = {
      version: NAVIGATION_STORAGE_VERSION,
      savedAt,
      state: snapshot,
    };
    let raw: string;
    try {
      raw = JSON.stringify(envelope);
    } catch {
      return;
    }
    pending = { raw, savedAt };
    if (timer !== null) return;
    if (savedAt - lastWriteAt >= throttleMs) {
      writePending();
      return;
    }
    const wait = Math.max(0, throttleMs - (savedAt - lastWriteAt));
    timer = schedule(() => {
      timer = null;
      if (disposed) return;
      writePending();
    }, wait);
  }

  function clear() {
    cancelTimer();
    pending = null;
    removeKey();
  }

  function load(nowMs?: number): NavigationSnapshot | null {
    if (!storage) return null;
    let text: string | null;
    try {
      text = storage.getItem(NAVIGATION_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!text) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      removeKey();
      return null;
    }
    if (!isPlainObject(parsed)) {
      removeKey();
      return null;
    }
    const envelope = parsed as Partial<PersistedEnvelope>;
    if (envelope.version !== NAVIGATION_STORAGE_VERSION) {
      removeKey();
      return null;
    }
    if (typeof envelope.savedAt !== 'number' || !Number.isFinite(envelope.savedAt)) {
      removeKey();
      return null;
    }
    const current = nowMs ?? clock();
    const age = current - envelope.savedAt;
    if (age < -MAX_CLOCK_SKEW_MS || age > ttlMs) {
      removeKey();
      return null;
    }
    const snapshot = normalizeSnapshot(envelope.state);
    if (!snapshot) {
      removeKey();
      return null;
    }
    return snapshot;
  }

  function dispose() {
    flush();
    disposed = true;
  }

  return { load, save, flush, clear, dispose };
}
