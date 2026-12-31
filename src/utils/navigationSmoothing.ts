import type { MapCoords } from '@/types/geo';
import { normalizeBearing } from '@/utils/navigation';

export const MIN_SMOOTHING_DURATION_MS = 120;
export const MAX_SMOOTHING_DURATION_MS = 800;
export const DEFAULT_SMOOTHING_DURATION_MS = 450;
export const MIN_NAVIGATION_ZOOM = 7;
export const MAX_NAVIGATION_ZOOM = 18;
export const DEFAULT_NAVIGATION_ZOOM = 17;

export interface NavigationPose {
  lat: number;
  lon: number;
  heading: number;
  zoom: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

/**
 * Écart d'angle le plus court entre deux caps, dans l'intervalle ]-180, 180].
 * Exemple : 359° → 1° donne +2° (et non -358°).
 */
export function shortestHeadingDelta(fromDegrees: number, toDegrees: number): number {
  const from = normalizeBearing(fromDegrees);
  const to = normalizeBearing(toDegrees);
  let delta = (to - from) % 360;
  if (delta > 180) delta -= 360;
  if (delta <= -180) delta += 360;
  return delta;
}

export function interpolateHeading(fromDegrees: number, toDegrees: number, t: number): number {
  const progress = clamp01(t);
  return normalizeBearing(fromDegrees + shortestHeadingDelta(fromDegrees, toDegrees) * progress);
}

export function interpolateCoords(from: MapCoords, to: MapCoords, t: number): MapCoords {
  const progress = clamp01(t);
  return {
    lat: from.lat + (to.lat - from.lat) * progress,
    lon: from.lon + (to.lon - from.lon) * progress,
  };
}

export function easeOutCubic(t: number): number {
  const progress = clamp01(t);
  return 1 - (1 - progress) ** 3;
}

/**
 * Durée d'animation bornée [120, 800] ms : calée sur le temps de parcours
 * entre deux relevés lorsque la vitesse est connue, valeur par défaut sinon.
 */
export function computeSmoothingDurationMs(
  distanceMeters: number,
  speedMetersPerSecond: number | null | undefined,
): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    return MIN_SMOOTHING_DURATION_MS;
  }
  if (
    typeof speedMetersPerSecond !== 'number' ||
    !Number.isFinite(speedMetersPerSecond) ||
    speedMetersPerSecond <= 0.5
  ) {
    return DEFAULT_SMOOTHING_DURATION_MS;
  }
  const expectedMs = (distanceMeters / speedMetersPerSecond) * 1000;
  if (!Number.isFinite(expectedMs)) return DEFAULT_SMOOTHING_DURATION_MS;
  return Math.round(clamp(expectedMs, MIN_SMOOTHING_DURATION_MS, MAX_SMOOTHING_DURATION_MS));
}

const ZOOM_BY_SPEED_KMH: readonly (readonly [number, number])[] = [
  [0, DEFAULT_NAVIGATION_ZOOM],
  [50, DEFAULT_NAVIGATION_ZOOM],
  [90, 16],
  [130, 15.2],
  [250, 13],
  [500, 11],
  [1000, 9],
  [1800, 7.5],
];

/**
 * Zoom adaptatif : resserré en ville, élargi à haute vitesse pour garder
 * une distance de visibilité suffisante devant l'utilisateur.
 */
export function navigationZoomForSpeed(
  speedMetersPerSecond: number | null | undefined,
  baseZoom: number = DEFAULT_NAVIGATION_ZOOM,
): number {
  const safeBase = Number.isFinite(baseZoom)
    ? clamp(baseZoom, MIN_NAVIGATION_ZOOM, MAX_NAVIGATION_ZOOM)
    : DEFAULT_NAVIGATION_ZOOM;
  if (
    typeof speedMetersPerSecond !== 'number' ||
    !Number.isFinite(speedMetersPerSecond) ||
    speedMetersPerSecond <= 0
  ) {
    return safeBase;
  }
  const speedKmh = speedMetersPerSecond * 3.6;
  if (speedKmh <= ZOOM_BY_SPEED_KMH[0][0]) return safeBase;
  for (let i = 1; i < ZOOM_BY_SPEED_KMH.length; i += 1) {
    const [upperSpeed, upperZoom] = ZOOM_BY_SPEED_KMH[i];
    const [lowerSpeed, lowerZoom] = ZOOM_BY_SPEED_KMH[i - 1];
    if (speedKmh <= upperSpeed) {
      const ratio = (speedKmh - lowerSpeed) / (upperSpeed - lowerSpeed);
      const interpolated = lowerZoom + (upperZoom - lowerZoom) * ratio;
      const offset = interpolated - DEFAULT_NAVIGATION_ZOOM;
      return clamp(safeBase + offset, MIN_NAVIGATION_ZOOM, MAX_NAVIGATION_ZOOM);
    }
  }
  const lastZoom = ZOOM_BY_SPEED_KMH[ZOOM_BY_SPEED_KMH.length - 1][1];
  return clamp(safeBase + (lastZoom - DEFAULT_NAVIGATION_ZOOM), MIN_NAVIGATION_ZOOM, MAX_NAVIGATION_ZOOM);
}

export function createNavigationPose(
  coords: MapCoords,
  heading: number | null | undefined,
  speedMetersPerSecond: number | null | undefined,
  fallbackHeading = 0,
  baseZoom: number = DEFAULT_NAVIGATION_ZOOM,
): NavigationPose {
  const resolvedHeading =
    typeof heading === 'number' && Number.isFinite(heading)
      ? normalizeBearing(heading)
      : normalizeBearing(fallbackHeading);
  return {
    lat: coords.lat,
    lon: coords.lon,
    heading: resolvedHeading,
    zoom: navigationZoomForSpeed(speedMetersPerSecond, baseZoom),
  };
}

export function interpolateNavigationPose(
  from: NavigationPose,
  to: NavigationPose,
  t: number,
): NavigationPose {
  const progress = clamp01(t);
  const coords = interpolateCoords(from, to, progress);
  return {
    lat: coords.lat,
    lon: coords.lon,
    heading: interpolateHeading(from.heading, to.heading, progress),
    zoom: from.zoom + (to.zoom - from.zoom) * progress,
  };
}
