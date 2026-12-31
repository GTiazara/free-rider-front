import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createNativeScreenWakeLock,
  createScreenWakeLock,
  createWebScreenWakeLock,
} from './screenWakeLock';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  keepAwake: vi.fn<() => Promise<void>>(),
  allowSleep: vi.fn<() => Promise<void>>(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
}));

vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: {
    keepAwake: mocks.keepAwake,
    allowSleep: mocks.allowSleep,
  },
}));

interface FakeSentinel {
  readonly released: boolean;
  release: ReturnType<typeof vi.fn<() => Promise<void>>>;
  addEventListener: ReturnType<typeof vi.fn>;
  emitRelease(): void;
}

function createSentinel(): FakeSentinel {
  const listeners: Array<() => void> = [];
  let released = false;
  return {
    get released() {
      return released;
    },
    release: vi.fn(async () => {
      if (released) return;
      released = true;
      for (const listener of listeners) listener();
    }),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === 'release') listeners.push(listener);
    }),
    emitRelease() {
      if (released) return;
      released = true;
      for (const listener of listeners) listener();
    },
  };
}

function installWakeLock(
  request: (type: string) => Promise<FakeSentinel>,
) {
  const spy = vi.fn(request);
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: spy },
  });
  return spy;
}

function removeWakeLock() {
  Reflect.deleteProperty(navigator, 'wakeLock');
}

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => value,
  });
}

function dispatchVisibilityChange() {
  document.dispatchEvent(new Event('visibilitychange'));
}

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

describe('screenWakeLock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isNativePlatform.mockReturnValue(false);
    mocks.keepAwake.mockResolvedValue(undefined);
    mocks.allowSleep.mockResolvedValue(undefined);
    setVisibility('visible');
  });

  afterEach(() => {
    removeWakeLock();
    Reflect.deleteProperty(document, 'visibilityState');
    vi.restoreAllMocks();
  });

  it('web : se déclare non supporté sans API et reste silencieux', () => {
    removeWakeLock();
    const lock = createWebScreenWakeLock();

    expect(lock.supported).toBe(false);
    expect(() => lock.acquire()).not.toThrow();
    expect(() => lock.release()).not.toThrow();
    expect(() => lock.dispose()).not.toThrow();
  });

  it('web : acquiert un verrou, ignore les demandes répétées et le libère', async () => {
    const sentinel = createSentinel();
    const request = installWakeLock(async () => sentinel);
    const lock = createWebScreenWakeLock();

    expect(lock.supported).toBe(true);
    lock.acquire();
    lock.acquire();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');

    await settle();
    expect(sentinel.addEventListener).toHaveBeenCalledWith('release', expect.any(Function));

    lock.release();
    expect(sentinel.release).toHaveBeenCalledTimes(1);

    const second = createSentinel();
    request.mockResolvedValue(second);
    lock.acquire();
    expect(request).toHaveBeenCalledTimes(2);
    await settle();
    expect(second.addEventListener).toHaveBeenCalledTimes(1);
  });

  it('web : réacquiert le verrou au retour au premier plan après libération automatique', async () => {
    const first = createSentinel();
    const second = createSentinel();
    const request = installWakeLock(async () => first);
    const lock = createWebScreenWakeLock();
    lock.acquire();
    await settle();

    // Comme le navigateur, on libère le verrou quand l'onglet passe en arrière-plan.
    first.emitRelease();
    setVisibility('hidden');
    dispatchVisibilityChange();
    expect(request).toHaveBeenCalledTimes(1);

    request.mockResolvedValue(second);
    setVisibility('visible');
    dispatchVisibilityChange();
    expect(request).toHaveBeenCalledTimes(2);
    await settle();

    lock.release();
    expect(second.release).toHaveBeenCalledTimes(1);
    expect(first.release).not.toHaveBeenCalled();
  });

  it('web : ne demande rien lorsque l’onglet est masqué et redemande au retour', async () => {
    const sentinel = createSentinel();
    const request = installWakeLock(async () => sentinel);
    setVisibility('hidden');
    const lock = createWebScreenWakeLock();

    lock.acquire();
    expect(request).not.toHaveBeenCalled();

    setVisibility('visible');
    dispatchVisibilityChange();
    expect(request).toHaveBeenCalledTimes(1);
    await settle();
  });

  it('web : libère immédiatement un verrou obtenu après la fin de la navigation', async () => {
    let resolveRequest: (sentinel: FakeSentinel) => void = () => undefined;
    const sentinel = createSentinel();
    const request = installWakeLock(
      () =>
        new Promise<FakeSentinel>(resolve => {
          resolveRequest = resolve;
        }),
    );
    const lock = createWebScreenWakeLock();

    lock.acquire();
    expect(request).toHaveBeenCalledTimes(1);
    lock.release();
    resolveRequest(sentinel);
    await settle();

    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('web : absorbe un refus de l’API ou une API qui lève', async () => {
    const request = installWakeLock(async () => {
      throw new Error('NotAllowedError');
    });
    const lock = createWebScreenWakeLock();

    expect(() => lock.acquire()).not.toThrow();
    await settle();
    expect(() => lock.release()).not.toThrow();

    const throwing = vi.fn(() => {
      throw new Error('boom');
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: throwing },
    });
    const secondLock = createWebScreenWakeLock();
    expect(() => secondLock.acquire()).not.toThrow();
    expect(throwing).toHaveBeenCalledTimes(1);
    expect(() => secondLock.release()).not.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('native : active keepAwake une seule fois et allowSleep une seule fois', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    const lock = createScreenWakeLock();

    expect(lock.supported).toBe(true);
    lock.acquire();
    lock.acquire();
    await settle();
    expect(mocks.keepAwake).toHaveBeenCalledTimes(1);
    expect(mocks.allowSleep).not.toHaveBeenCalled();

    lock.release();
    lock.release();
    await settle();
    expect(mocks.allowSleep).toHaveBeenCalledTimes(1);
  });

  it('native : sérialise acquire puis release et libère au dispose', async () => {
    let resolveKeepAwake: () => void = () => undefined;
    mocks.keepAwake.mockReturnValueOnce(
      new Promise<void>(resolve => {
        resolveKeepAwake = resolve;
      }),
    );
    const lock = createNativeScreenWakeLock();

    lock.acquire();
    // Laisse la première tâche de la chaîne démarrer keepAwake avant la libération.
    await Promise.resolve();
    lock.release();
    await settle();
    expect(mocks.keepAwake).toHaveBeenCalledTimes(1);
    expect(mocks.allowSleep).not.toHaveBeenCalled();

    resolveKeepAwake();
    await settle();
    expect(mocks.allowSleep).toHaveBeenCalledTimes(1);

    lock.acquire();
    await settle();
    expect(mocks.keepAwake).toHaveBeenCalledTimes(2);
    lock.dispose();
    lock.release();
    await settle();
    expect(mocks.allowSleep).toHaveBeenCalledTimes(2);
  });

  it('native : absorbe les erreurs du plugin sans interrompre la sérialisation', async () => {
    mocks.keepAwake.mockRejectedValueOnce(new Error('unsupported'));
    mocks.allowSleep.mockRejectedValueOnce(new Error('unsupported'));
    const lock = createNativeScreenWakeLock();

    expect(() => lock.acquire()).not.toThrow();
    await settle();
    expect(() => lock.release()).not.toThrow();
    await settle();

    lock.acquire();
    await settle();
    expect(mocks.keepAwake).toHaveBeenCalledTimes(2);
    lock.dispose();
    await settle();
    expect(mocks.allowSleep).toHaveBeenCalledTimes(2);
  });
});
