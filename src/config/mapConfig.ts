import type { MapCoords } from '@/types/geo';

export interface AppMapConfig {
  apiBaseUrl: string;
  mapStyleUrl: string;
  defaultCenter: MapCoords;
  defaultZoom: number;
}

function parseFiniteNumber(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

export function getMapConfig(): AppMapConfig {
  return {
    apiBaseUrl: (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, ''),
    mapStyleUrl: import.meta.env.VITE_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty',
    defaultCenter: {
      lat: parseFiniteNumber(import.meta.env.VITE_DEFAULT_CENTER_LAT, 45.764),
      lon: parseFiniteNumber(import.meta.env.VITE_DEFAULT_CENTER_LON, 4.8357),
    },
    defaultZoom: parseFiniteNumber(import.meta.env.VITE_DEFAULT_ZOOM, 12),
  };
}
