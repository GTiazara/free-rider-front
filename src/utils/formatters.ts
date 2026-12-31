import { fr } from '@/i18n/fr';
import type { MapCoords } from '@/types/geo';

export function formatCoordinates(coords: MapCoords): string {
  return `${coords.lat.toFixed(5)}, ${coords.lon.toFixed(5)}`;
}

export function formatPlaceType(type: string | null): string | null {
  if (!type) return null;
  const normalized = type.trim().toLowerCase();
  return fr.placeSheet.typeLabels[normalized] ?? null;
}
