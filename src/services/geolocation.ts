import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import type {
  GeolocationOutcome,
  GeolocationSample,
  GeolocationWatchCallback,
  GeolocationWatchError,
  GeolocationWatchErrorCallback,
  GeolocationWatchHandle,
  GeolocationWatchOptions,
} from '@/types/geo';

export interface GeolocationAdapter {
  getCurrentPosition(): Promise<GeolocationOutcome>;
  watchPosition(
    onSample: GeolocationWatchCallback,
    onError?: GeolocationWatchErrorCallback,
    options?: GeolocationWatchOptions,
  ): GeolocationWatchHandle;
}

const DEFAULT_WATCH_OPTIONS: Required<GeolocationWatchOptions> = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
};

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybe = error as { code?: number; message?: string };
  if (maybe.code === 1) return true;
  const msg = (maybe.message ?? '').toLowerCase();
  return msg.includes('denied') || msg.includes('permission');
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

interface SamplePosition {
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    altitude?: number | null;
    altitudeAccuracy?: number | null;
    heading?: number | null;
    headingAccuracy?: number | null;
    speed?: number | null;
    speedAccuracy?: number | null;
  };
  timestamp?: number;
}

function toSample(position: SamplePosition): GeolocationSample {
  const coords = position.coords;
  return {
    lat: coords.latitude,
    lon: coords.longitude,
    accuracy: finiteOrNull(coords.accuracy),
    altitude: finiteOrNull(coords.altitude),
    altitudeAccuracy: finiteOrNull(coords.altitudeAccuracy),
    heading: finiteOrNull(coords.heading),
    headingAccuracy: finiteOrNull(coords.headingAccuracy),
    speed: finiteOrNull(coords.speed),
    speedAccuracy: finiteOrNull(coords.speedAccuracy),
    timestamp: finiteOrNull(position.timestamp) ?? Date.now(),
  };
}

function toWatchError(error: unknown): GeolocationWatchError {
  return isPermissionDeniedError(error) ? 'denied' : 'unavailable';
}

export function createGeolocationAdapter(): GeolocationAdapter {
  return {
    async getCurrentPosition(): Promise<GeolocationOutcome> {
      try {
        if (Capacitor.isNativePlatform()) {
          const perm = await Geolocation.checkPermissions();
          if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
            const requested = await Geolocation.requestPermissions();
            if (requested.location !== 'granted' && requested.coarseLocation !== 'granted') {
              return { status: 'denied' };
            }
          }
          const position = await Geolocation.getCurrentPosition({
            enableHighAccuracy: true,
            timeout: 10000,
          });
          return {
            status: 'granted',
            location: {
              lat: position.coords.latitude,
              lon: position.coords.longitude,
            },
            accuracy: position.coords.accuracy,
          };
        }

        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          return { status: 'unavailable' };
        }

        return await new Promise<GeolocationOutcome>(resolve => {
          navigator.geolocation.getCurrentPosition(
            position => {
              resolve({
                status: 'granted',
                location: {
                  lat: position.coords.latitude,
                  lon: position.coords.longitude,
                },
                accuracy: position.coords.accuracy,
              });
            },
            error => {
              if (isPermissionDeniedError(error)) {
                resolve({ status: 'denied' });
              } else {
                resolve({ status: 'unavailable' });
              }
            },
            {
              enableHighAccuracy: true,
              timeout: 10000,
              maximumAge: 15000,
            },
          );
        });
      } catch (error) {
        return isPermissionDeniedError(error) ? { status: 'denied' } : { status: 'unavailable' };
      }
    },

    watchPosition(
      onSample: GeolocationWatchCallback,
      onError?: GeolocationWatchErrorCallback,
      options?: GeolocationWatchOptions,
    ): GeolocationWatchHandle {
      const watchOptions = { ...DEFAULT_WATCH_OPTIONS, ...options };
      let removed = false;
      let nativeWatchId: string | null = null;

      const emitSample = (position: SamplePosition) => {
        if (removed) return;
        if (
          !position ||
          !position.coords ||
          !Number.isFinite(position.coords.latitude) ||
          !Number.isFinite(position.coords.longitude)
        ) {
          return;
        }
        onSample(toSample(position));
      };

      const emitError = (error: unknown) => {
        if (removed) return;
        onError?.(toWatchError(error));
      };

      if (Capacitor.isNativePlatform()) {
        void (async () => {
          try {
            let perm = await Geolocation.checkPermissions();
            if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
              perm = await Geolocation.requestPermissions();
            }
            if (removed) return;
            if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
              emitError({ code: 1, message: 'Permission denied' });
              return;
            }
            const id = await Geolocation.watchPosition(
              {
                enableHighAccuracy: watchOptions.enableHighAccuracy,
                timeout: watchOptions.timeout,
                maximumAge: watchOptions.maximumAge,
              },
              (position, err) => {
                if (err) {
                  emitError(err);
                  return;
                }
                if (position) emitSample(position);
              },
            );
            if (removed) {
              await Geolocation.clearWatch({ id }).catch(() => undefined);
              return;
            }
            nativeWatchId = id;
          } catch (error) {
            emitError(error);
          }
        })();

        return {
          remove() {
            if (removed) return;
            removed = true;
            const id = nativeWatchId;
            nativeWatchId = null;
            if (id !== null) {
              void Geolocation.clearWatch({ id }).catch(() => undefined);
            }
          },
        };
      }

      if (typeof navigator === 'undefined' || !navigator.geolocation?.watchPosition) {
        onError?.('unavailable');
        return { remove() {} };
      }

      let webWatchId: number | null = null;
      try {
        webWatchId = navigator.geolocation.watchPosition(
          emitSample,
          emitError,
          {
            enableHighAccuracy: watchOptions.enableHighAccuracy,
            timeout: watchOptions.timeout,
            maximumAge: watchOptions.maximumAge,
          },
        );
      } catch (error) {
        emitError(error);
      }

      return {
        remove() {
          if (removed) return;
          removed = true;
          if (webWatchId !== null && navigator.geolocation?.clearWatch) {
            navigator.geolocation.clearWatch(webWatchId);
          }
          webWatchId = null;
        },
      };
    },
  };
}
