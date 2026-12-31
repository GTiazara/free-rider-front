import { KeepAwake } from '@capacitor-community/keep-awake';
import { Capacitor } from '@capacitor/core';

/**
 * Contrat de maintien de l'écran allumé pendant une navigation active.
 * Toutes les opérations sont idempotentes et ne lèvent jamais d'erreur :
 * si l'API ou le plugin n'est pas disponible, le guidage continue normalement.
 */
export interface ScreenWakeLock {
  readonly supported: boolean;
  acquire(): void;
  release(): void;
  dispose(): void;
}

interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void> | void;
  addEventListener?(type: 'release', listener: () => void): void;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

type NavigatorWithWakeLock = Navigator & { wakeLock?: WakeLockApi };

function getWakeLockApi(): WakeLockApi | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as NavigatorWithWakeLock).wakeLock;
  if (!candidate || typeof candidate.request !== 'function') return null;
  return candidate;
}

function safeRelease(lock: WakeLockSentinelLike): void {
  try {
    void Promise.resolve(lock.release()).catch(() => undefined);
  } catch {
    // La libération du verrou d'écran est un bonus : aucune erreur ne doit remonter.
  }
}

/**
 * Implémentation web basée sur la Screen Wake Lock API.
 * Le navigateur libère automatiquement le verrou lorsque l'onglet passe en
 * arrière-plan ; on réacquiert donc le verrou au retour au premier plan tant
 * que la navigation est active.
 */
export function createWebScreenWakeLock(): ScreenWakeLock {
  const api = getWakeLockApi();
  let desired = false;
  let disposed = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let pending = false;
  let listening = false;

  const handleVisibilityChange = () => {
    if (
      typeof document === 'undefined' ||
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    requestLock();
  };

  function attachVisibilityListener() {
    if (listening || typeof document === 'undefined') return;
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    listening = true;
  }

  function detachVisibilityListener() {
    if (!listening || typeof document === 'undefined') return;
    if (typeof document.removeEventListener !== 'function') return;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    listening = false;
  }

  function requestLock() {
    if (!api || !desired || disposed || sentinel || pending) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    let request: Promise<WakeLockSentinelLike>;
    try {
      request = api.request('screen');
    } catch {
      return;
    }

    pending = true;
    Promise.resolve(request)
      .then(lock => {
        pending = false;
        if (!desired || disposed) {
          safeRelease(lock);
          return;
        }
        sentinel = lock;
        if (typeof lock.addEventListener === 'function') {
          lock.addEventListener('release', () => {
            if (sentinel === lock) sentinel = null;
          });
        }
      })
      .catch(() => {
        pending = false;
      });
  }

  return {
    supported: api !== null,
    acquire(): void {
      if (disposed || desired) return;
      desired = true;
      attachVisibilityListener();
      requestLock();
    },
    release(): void {
      desired = false;
      detachVisibilityListener();
      const lock = sentinel;
      sentinel = null;
      if (lock) safeRelease(lock);
    },
    dispose(): void {
      if (disposed) return;
      desired = false;
      detachVisibilityListener();
      const lock = sentinel;
      sentinel = null;
      if (lock) safeRelease(lock);
      disposed = true;
    },
  };
}

/**
 * Implémentation native Capacitor (Android/iOS) via `@capacitor-community/keep-awake`.
 * Les appels sont sérialisés pour garantir l'ordre `keepAwake` puis `allowSleep`
 * même si la navigation démarre et s'arrête très vite.
 */
export function createNativeScreenWakeLock(): ScreenWakeLock {
  let desired = false;
  let disposed = false;
  let chain: Promise<unknown> = Promise.resolve();

  function enqueue(task: () => Promise<void>) {
    chain = chain.then(task).catch(() => undefined);
  }

  return {
    supported: true,
    acquire(): void {
      if (disposed || desired) return;
      desired = true;
      enqueue(() => (desired && !disposed ? KeepAwake.keepAwake() : Promise.resolve()));
    },
    release(): void {
      if (!desired) return;
      desired = false;
      enqueue(() => KeepAwake.allowSleep());
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (!desired) return;
      desired = false;
      enqueue(() => KeepAwake.allowSleep());
    },
  };
}

export function createScreenWakeLock(): ScreenWakeLock {
  return Capacitor.isNativePlatform()
    ? createNativeScreenWakeLock()
    : createWebScreenWakeLock();
}
