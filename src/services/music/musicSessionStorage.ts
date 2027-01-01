import type { MusicRepeatMode, PersistedMusicSession } from '@/types/music';

export const MUSIC_SESSION_STORAGE_KEY = 'logposemap.music.session.v1';
export const MUSIC_SESSION_STORAGE_VERSION = 1;
export const MUSIC_SESSION_SAVE_THROTTLE_MS = 1000;

export interface MusicSessionStorage {
  load(): PersistedMusicSession | null;
  save(session: PersistedMusicSession): void;
  flush(): void;
  clear(): void;
  dispose(): void;
}

export interface CreateMusicSessionStorageOptions {
  storage?: Storage | null;
  throttleMs?: number;
  now?: () => number;
  setTimeoutFn?: (handler: () => void, timeout: number) => number;
  clearTimeoutFn?: (handle: number) => void;
}

interface PersistedEnvelope {
  version: number;
  state: unknown;
}

const REPEAT_MODES: readonly MusicRepeatMode[] = ['off', 'all', 'one'];

export const DEFAULT_MUSIC_SESSION: PersistedMusicSession = {
  currentTrackId: null,
  positionSeconds: 0,
  volume: 1,
  muted: false,
  shuffle: false,
  repeat: 'off',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeMusicSession(raw: unknown): PersistedMusicSession | null {
  if (!isPlainObject(raw)) return null;
  const currentTrackId =
    typeof raw.currentTrackId === 'string' && raw.currentTrackId.trim().length > 0
      ? raw.currentTrackId
      : null;
  const positionSeconds =
    typeof raw.positionSeconds === 'number' &&
    Number.isFinite(raw.positionSeconds) &&
    raw.positionSeconds >= 0
      ? raw.positionSeconds
      : 0;
  const volume =
    typeof raw.volume === 'number' && Number.isFinite(raw.volume)
      ? clamp(raw.volume, 0, 1)
      : 1;
  const muted = raw.muted === true;
  const shuffle = raw.shuffle === true;
  const repeat = REPEAT_MODES.includes(raw.repeat as MusicRepeatMode)
    ? (raw.repeat as MusicRepeatMode)
    : 'off';
  return { currentTrackId, positionSeconds, volume, muted, shuffle, repeat };
}

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createMusicSessionStorage(
  options: CreateMusicSessionStorageOptions = {},
): MusicSessionStorage {
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  const throttleMs = Math.max(0, options.throttleMs ?? MUSIC_SESSION_SAVE_THROTTLE_MS);
  const clock = options.now ?? (() => Date.now());
  const schedule =
    options.setTimeoutFn ??
    ((handler: () => void, timeout: number) =>
      setTimeout(handler, timeout) as unknown as number);
  const cancel =
    options.clearTimeoutFn ??
    ((handle: number) => {
      clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    });

  let pending: string | null = null;
  let timer: number | null = null;
  let lastWriteAt = Number.NEGATIVE_INFINITY;
  let disposed = false;

  function removeKey(): void {
    if (!storage) return;
    try {
      storage.removeItem(MUSIC_SESSION_STORAGE_KEY);
    } catch {
      // Stockage indisponible : ignorer sans interrompre la musique.
    }
  }

  function writePending(): void {
    if (!storage || pending === null) return;
    const raw = pending;
    pending = null;
    try {
      storage.setItem(MUSIC_SESSION_STORAGE_KEY, raw);
      lastWriteAt = clock();
    } catch {
      // Quota dépassé ou stockage bloqué : la lecture continue.
    }
  }

  function cancelTimer(): void {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  function flush(): void {
    cancelTimer();
    writePending();
  }

  function save(session: PersistedMusicSession): void {
    if (disposed) return;
    const normalized = normalizeMusicSession(session) ?? { ...DEFAULT_MUSIC_SESSION };
    const envelope: PersistedEnvelope = {
      version: MUSIC_SESSION_STORAGE_VERSION,
      state: normalized,
    };
    let raw: string;
    try {
      raw = JSON.stringify(envelope);
    } catch {
      return;
    }
    pending = raw;
    if (timer !== null) return;
    const now = clock();
    if (now - lastWriteAt >= throttleMs) {
      writePending();
      return;
    }
    const wait = Math.max(0, throttleMs - (now - lastWriteAt));
    timer = schedule(() => {
      timer = null;
      if (disposed) return;
      writePending();
    }, wait);
  }

  function load(): PersistedMusicSession | null {
    if (!storage) return null;
    let text: string | null;
    try {
      text = storage.getItem(MUSIC_SESSION_STORAGE_KEY);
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
    if (envelope.version !== MUSIC_SESSION_STORAGE_VERSION) {
      removeKey();
      return null;
    }
    const state = normalizeMusicSession(envelope.state);
    if (!state) {
      removeKey();
      return null;
    }
    return state;
  }

  function clear(): void {
    cancelTimer();
    pending = null;
    removeKey();
  }

  function dispose(): void {
    flush();
    disposed = true;
  }

  return { load, save, flush, clear, dispose };
}
