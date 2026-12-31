import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeolocationAdapter } from './geolocation';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getCurrentPosition: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    checkPermissions: mocks.checkPermissions,
    requestPermissions: mocks.requestPermissions,
    getCurrentPosition: mocks.getCurrentPosition,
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
});
