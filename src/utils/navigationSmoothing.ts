import type { MapCoords } from '@/types/geo';
import { normalizeBearing } from '@/utils/navigation';

export const MIN_SMOOTHING_DURATION_MS = 120;
export const MAX_SMOOTHING_DURATION_MS = 800;
export const DEFAULT_SMOOTHING_DURATION_MS = 450;
export const MIN_NAVIGATION_ZOOM = 7;
export const MAX_NAVIGATION_ZOOM = 18;
export const DEFAULT_NAVIGATION_ZOOM = 17;
/**
 * Position verticale cible du marqueur utilisateur, en fraction de la hauteur
 * de la carte : sous le centre géométrique pour laisser plus de route à venir
 * visible au-dessus du véhicule (anticipation).
 */
export const NAVIGATION_MARKER_SCREEN_RATIO = 0.68;

export interface NavigationCameraPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface NavigationCameraPaddingOptions {
  viewportHeight: number;
  topInset?: number;
  bottomInset?: number;
  left?: number;
  right?: number;
  markerScreenRatio?: number;
}

export interface NavigationPose {
  lat: number;
  lon: number;
  heading: number;
  zoom: number;
  pitch: number;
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

/**
 * Rotation écran (CSS, horaire depuis le haut) de la flèche du marqueur.
 *
 * Le cap est une direction géographique (0° = nord) alors que la carte peut
 * être pivotée (bearing MapLibre = direction géographique affichée vers le
 * haut). En navigation « cap en haut », `bearing === heading` : la flèche
 * doit rester pointée vers le haut (0°), pas être tournée une seconde fois du
 * cap absolu. Quand l'utilisateur fait pivoter la carte, la flèche reste
 * alignée sur la direction réelle : `heading - bearing`.
 */
export function resolveMarkerRotation(
  headingDegrees: number | null | undefined,
  mapBearingDegrees: number | null | undefined,
): number {
  if (typeof headingDegrees !== 'number' || !Number.isFinite(headingDegrees)) {
    return 0;
  }
  const mapBearing =
    typeof mapBearingDegrees === 'number' && Number.isFinite(mapBearingDegrees)
      ? mapBearingDegrees
      : 0;
  return normalizeBearing(headingDegrees - mapBearing);
}

/**
 * Padding caméra MapLibre pour la navigation.
 *
 * MapLibre place le centre demandé au milieu de la zone restante après padding
 * (`y = top + (hauteur - top - bottom) / 2`). On choisit donc un padding haut
 * supérieur au padding bas pour projeter le marqueur utilisateur dans la partie
 * basse de l'écran (ratio ~0,68) : la majorité de la carte montre la route à
 * venir. Le padding bas réserve la zone du HUD compact sans jamais faire
 * disparaître le marqueur ni réduire la zone utile sous un minimum lisible.
 */
export function computeNavigationCameraPadding(
  options: NavigationCameraPaddingOptions,
): NavigationCameraPadding {
  const rawHeight = options.viewportHeight;
  const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 640;
  const left = Number.isFinite(options.left) ? Math.max(0, options.left ?? 0) : 28;
  const right = Number.isFinite(options.right) ? Math.max(0, options.right ?? 0) : 28;
  const targetRatio = Number.isFinite(options.markerScreenRatio)
    ? clamp(options.markerScreenRatio ?? NAVIGATION_MARKER_SCREEN_RATIO, 0.5, 0.85)
    : NAVIGATION_MARKER_SCREEN_RATIO;
  const topInset = Number.isFinite(options.topInset) ? Math.max(0, options.topInset ?? 0) : 0;
  const requestedBottom = Number.isFinite(options.bottomInset)
    ? Math.max(0, options.bottomInset ?? 0)
    : 0;
  const minVisibleHeight = Math.min(180, height * 0.22);
  // Le HUD bas ne doit pas absorber toute la hauteur visible : on borne sa
  // réserve pour garder au moins la zone utile minimale sous les overlays.
  const maxBottom = Math.max(0, height - minVisibleHeight - Math.min(topInset, height * 0.25) - 16);
  const bottom = Math.min(requestedBottom, maxBottom);
  const maxTop = Math.max(0, height - bottom - minVisibleHeight);
  const minTop = Math.min(topInset, maxTop);
  const desiredTop = bottom + (2 * targetRatio - 1) * height;
  const top = clamp(desiredTop, minTop, maxTop);
  return {
    top: Math.round(top),
    right: Math.round(right),
    bottom: Math.round(bottom),
    left: Math.round(left),
  };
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
  pitch = 52,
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
    pitch: Number.isFinite(pitch) ? clamp(pitch, 0, 60) : 52,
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
    pitch: from.pitch + (to.pitch - from.pitch) * progress,
  };
}
