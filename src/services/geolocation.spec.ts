import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeolocationAdapter } from './geolocation';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getCurrentPosition: vi.fn(),
  watchPosition: vi.fn(),
  clearWatch: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    checkPermissions: mocks.checkPermissions,
    requestPermissions: mocks.requestPermissions,
    getCurrentPosition: mocks.getCurrentPosition,
    watchPosition: mocks.watchPosition,
    clearWatch: mocks.clearWatch,
  },
}));

describe('createGeolocationAdapter', () => {
  const originalGeo = navigator.geolocation;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isNativePlatform.mockReturnValue(false);
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: originalGeo,
      configurable: true,
    });
  });

  it('web: retourne granted avec les coordonnées quand la permission est accordée', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) => {
          success({
            coords: { latitude: 45.76, longitude: 4.83, accuracy: 12 },
          } as GeolocationPosition);
        },
      },
    });

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(outcome).toEqual({
      status: 'granted',
      location: { lat: 45.76, lon: 4.83 },
      accuracy: 12,
    });
  });

  it('web: retourne denied quand l’utilisateur refuse la permission', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_s: PositionCallback, err: PositionErrorCallback) => {
          err({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
        },
      },
    });

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(outcome).toEqual({ status: 'denied' });
  });

  it('web: retourne unavailable si le GPS échoue ou est absent', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: undefined,
    });

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(outcome).toEqual({ status: 'unavailable' });
  });

  it('native: demande la permission et retourne granted si acceptée', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    mocks.requestPermissions.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
    mocks.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 45.75, longitude: 4.85, accuracy: 8 },
    });

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(mocks.requestPermissions).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      status: 'granted',
      location: { lat: 45.75, lon: 4.85 },
      accuracy: 8,
    });
  });

  it('native: retourne denied si la permission reste refusée', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });
    mocks.requestPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(outcome).toEqual({ status: 'denied' });
    expect(mocks.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('native: retourne denied si getCurrentPosition lève une erreur de permission', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
    mocks.getCurrentPosition.mockRejectedValue(new Error('Location permission denied'));

    const outcome = await createGeolocationAdapter().getCurrentPosition();
    expect(outcome).toEqual({ status: 'denied' });
  });

  it('web: watchPosition transmet les options, émet les relevés et libère le suivi', () => {
    const callbacks: { success?: PositionCallback; error?: PositionErrorCallback } = {};
    let receivedOptions: PositionOptions | undefined;
    const watchPosition = vi.fn((success: PositionCallback, error: PositionErrorCallback, options?: PositionOptions) => {
      callbacks.success = success;
      callbacks.error = error;
      receivedOptions = options;
      return 42;
    });
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition, clearWatch },
    });

    const onSample = vi.fn();
    const onError = vi.fn();
    const handle = createGeolocationAdapter().watchPosition(onSample, onError, { timeout: 5000 });

    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(receivedOptions).toEqual({
      enableHighAccuracy: true,
      timeout: 5000,
      maximumAge: 1000,
    });

    callbacks.success?.({
      coords: {
        latitude: 45.76,
        longitude: 4.83,
        accuracy: 10,
        heading: 90,
        speed: 12.5,
      },
      timestamp: 1700000000000,
    } as GeolocationPosition);

    expect(onSample).toHaveBeenCalledWith({
      lat: 45.76,
      lon: 4.83,
      accuracy: 10,
      heading: 90,
      speed: 12.5,
      timestamp: 1700000000000,
    });

    callbacks.error?.({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
    expect(onError).toHaveBeenLastCalledWith('denied');
    callbacks.error?.({ code: 3, message: 'Timeout' } as GeolocationPositionError);
    expect(onError).toHaveBeenLastCalledWith('unavailable');

    handle.remove();
    expect(clearWatch).toHaveBeenCalledWith(42);

    callbacks.success?.({
      coords: { latitude: 46, longitude: 5 },
      timestamp: 1700000001000,
    } as GeolocationPosition);
    expect(onSample).toHaveBeenCalledTimes(1);

    handle.remove();
    expect(clearWatch).toHaveBeenCalledTimes(1);
  });

  it('web: watchPosition signale unavailable si l’API est absente', () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: undefined,
    });
    const onError = vi.fn();
    const handle = createGeolocationAdapter().watchPosition(vi.fn(), onError);
    expect(onError).toHaveBeenCalledWith('unavailable');
    expect(() => handle.remove()).not.toThrow();
  });

  it('web: watchPosition ignore les positions invalides sans lever d’erreur', () => {
    const callbacks: { success?: PositionCallback } = {};
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        watchPosition: (success: PositionCallback) => {
          callbacks.success = success;
          return 7;
        },
        clearWatch: vi.fn(),
      },
    });
    const onSample = vi.fn();
    createGeolocationAdapter().watchPosition(onSample);
    callbacks.success?.({
      coords: { latitude: Number.NaN, longitude: 4.83 },
      timestamp: 1700000000000,
    } as GeolocationPosition);
    expect(onSample).not.toHaveBeenCalled();
  });

  it('native: watchPosition attend la permission, émet les relevés et appelle clearWatch', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockResolvedValue({ location: 'granted', coarseLocation: 'granted' });
    const callbacks: { native?: (position: unknown, error?: unknown) => void } = {};
    mocks.watchPosition.mockImplementation(async (_options: unknown, callback: typeof callbacks.native) => {
      callbacks.native = callback;
      return 'watch-native-1';
    });
    mocks.clearWatch.mockResolvedValue(undefined);

    const onSample = vi.fn();
    const onError = vi.fn();
    const handle = createGeolocationAdapter().watchPosition(onSample, onError, {
      enableHighAccuracy: false,
      timeout: 2000,
      maximumAge: 500,
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.watchPosition).toHaveBeenCalledWith(
      { enableHighAccuracy: false, timeout: 2000, maximumAge: 500 },
      expect.any(Function),
    );

    callbacks.native?.(
      {
        coords: { latitude: 45.75, longitude: 4.85, accuracy: 6, heading: null, speed: null },
        timestamp: 1700000002000,
      },
      null,
    );
    expect(onSample).toHaveBeenCalledWith({
      lat: 45.75,
      lon: 4.85,
      accuracy: 6,
      heading: null,
      speed: null,
      timestamp: 1700000002000,
    });

    callbacks.native?.(null, { code: 1, message: 'Permission denied' });
    expect(onError).toHaveBeenCalledWith('denied');

    handle.remove();
    await Promise.resolve();
    expect(mocks.clearWatch).toHaveBeenCalledWith({ id: 'watch-native-1' });
  });

  it('native: watchPosition signale denied si la permission reste refusée', async () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    mocks.requestPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });

    const onError = vi.fn();
    createGeolocationAdapter().watchPosition(vi.fn(), onError);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith('denied');
    expect(mocks.watchPosition).not.toHaveBeenCalled();
  });
});
