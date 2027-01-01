import { fr } from '@/i18n/fr';
import type { MapCoords } from '@/types/geo';

const distanceFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export function formatCoordinates(coords: MapCoords): string {
  return `${coords.lat.toFixed(5)}, ${coords.lon.toFixed(5)}`;
}

export function formatPlaceType(type: string | null): string | null {
  if (!type) return null;
  const normalized = type.trim().toLowerCase();
  return fr.placeSheet.typeLabels[normalized] ?? null;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return fr.routing.unavailableValue;

  if (meters < 1000) {
    const roundedMeters = Math.round(meters);
    if (roundedMeters < 1000) {
      return `${roundedMeters} m`;
    }
  }

  return `${distanceFormatter.format(meters / 1000)} km`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return fr.routing.unavailableValue;

  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${String(minutes).padStart(2, '0')} min`;
}

export function formatSpeedKmh(speedMetersPerSecond: number | null | undefined): string {
  if (
    typeof speedMetersPerSecond !== 'number' ||
    !Number.isFinite(speedMetersPerSecond) ||
    speedMetersPerSecond < 0
  ) {
    return fr.routing.unavailableValue;
  }
  const kmh = Math.round(speedMetersPerSecond * 3.6);
  return `${kmh} ${fr.navigation.speedUnit}`;
}

export function formatTrackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
}

export function formatEta(durationSeconds: number, departure: Date = new Date()): string {
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds < 0 ||
    !(departure instanceof Date) ||
    Number.isNaN(departure.getTime())
  ) {
    return fr.routing.unavailableValue;
  }

  const arrival = new Date(departure.getTime() + Math.round(durationSeconds * 1000));
  const hours = String(arrival.getHours()).padStart(2, '0');
  const minutes = String(arrival.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}
