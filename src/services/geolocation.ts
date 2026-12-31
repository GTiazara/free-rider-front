import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import type { GeolocationOutcome } from '@/types/geo';

export interface GeolocationAdapter {
  getCurrentPosition(): Promise<GeolocationOutcome>;
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybe = error as { code?: number; message?: string };
  if (maybe.code === 1) return true;
  const msg = (maybe.message ?? '').toLowerCase();
  return msg.includes('denied') || msg.includes('permission');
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
  };
}
