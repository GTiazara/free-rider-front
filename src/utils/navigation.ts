import { fr } from '@/i18n/fr';
import { prepareNavigationRoute } from '@/services/geo/preparedRoute';
import type { MapCoords } from '@/types/geo';
import {
  normalizeSpeedLimitKmh,
  type RouteLane,
  type RouteOption,
  type RouteSpeedLimitRange,
  type RouteStep,
} from '@/types/routing';

export const EARTH_RADIUS_METERS = 6371000;
export const DEFAULT_OFF_ROUTE_THRESHOLD_METERS = 45;
export const DEFAULT_ARRIVAL_THRESHOLD_METERS = 25;
export const DEFAULT_ARRIVAL_OVERSHOOT_METERS = 1000;
// Sens inverse : cap à plus de 135° de la direction de l'itinéraire (demi-tour
// ou contre-sens franc), confirmé à vitesse exploitable pour éviter les faux
// positifs à l'arrêt ou lors d'un simple virage à angle droit.
export const DEFAULT_WRONG_WAY_ANGLE_DEGREES = 135;
export const DEFAULT_WRONG_WAY_MIN_SPEED_METERS_PER_SECOND = 2;
// Cohérence de direction affichée : écart considéré comme aligné jusqu'à 45°.
export const DEFAULT_DIRECTION_ALIGNED_MAX_DEGREES = 45;
export const VOICE_FAR_THRESHOLD_METERS = 500;
export const VOICE_NEAR_THRESHOLD_METERS = 200;
export const VOICE_NOW_THRESHOLD_METERS = 50;
export const MAX_GPS_ACCURACY_METERS = 150;
export const MIN_MOVEMENT_FOR_HEADING_METERS = 2;
// ~1800 km/h : accepte les vitesses extrêmes simulées (1000 km/h ≈ 278 m/s)
// tout en rejetant les sauts GPS aberrants (téléportations, glitchs).
export const MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND = 500;
export const MIN_GPS_MOVE_WINDOW_SECONDS = 2;
export const MAX_GPS_SAMPLE_AGE_MS = 15_000;
export const GPS_STALE_TIMEOUT_MS = 12_000;
export const SPEED_LIMIT_TOLERANCE_KMH = 5;
const MIN_EPOCH_TIMESTAMP_MS = 1_000_000_000_000;
const METERS_PER_DEGREE = 111_320;

export type NavigationRoute = Pick<
  RouteOption,
  'geometry' | 'distanceMeters' | 'durationSeconds'
> & {
  steps?: readonly RouteStep[];
  speedLimits?: readonly RouteSpeedLimitRange[];
};

export interface NavigationStateOptions {
  arrivalThresholdMeters?: number;
  offRouteThresholdMeters?: number;
  arrivalOvershootMeters?: number;
}

export interface NavigationState {
  hasFix: boolean;
  position: MapCoords;
  progressMeters: number;
  remainingMeters: number;
  remainingDurationSeconds: number;
  progressRatio: number;
  distanceFromRouteMeters: number;
  snappedPoint: MapCoords | null;
  segmentIndex: number;
  steps: readonly RouteStep[];
  currentStepIndex: number;
  currentStep: RouteStep | null;
  nextStep: RouteStep | null;
  distanceToNextStepMeters: number;
  /** Limitation de vitesse de la portion de route courante (km/h), repli étape. */
  speedLimitKmh?: number | null;
  /** Direction de l'itinéraire (cap du segment courant) pour comparer le cap. */
  routeBearingDegrees: number | null;
  offRoute: boolean;
  arrived: boolean;
  routeLengthMeters: number;
}

function isValidCoords(value: unknown): value is MapCoords {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { lat?: unknown; lon?: unknown };
  return (
    typeof candidate.lat === 'number' &&
    Number.isFinite(candidate.lat) &&
    candidate.lat >= -90 &&
    candidate.lat <= 90 &&
    typeof candidate.lon === 'number' &&
    Number.isFinite(candidate.lon) &&
    candidate.lon >= -180 &&
    candidate.lon <= 180
  );
}

export function isValidMapCoords(value: unknown): value is MapCoords {
  return isValidCoords(value);
}

export function sanitizeGpsSpeedMetersPerSecond(raw: unknown): number | null {
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    raw < 0 ||
    raw > MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND
  ) {
    return null;
  }
  return raw;
}

export function sanitizeGpsAccuracyMeters(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return raw;
}

export function isGpsSampleStaleByAge(
  timestamp: unknown,
  nowMs: number,
  maxAgeMs: number = MAX_GPS_SAMPLE_AGE_MS,
): boolean {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return false;
  }
  // Les horodatages non epoch (tests, horloges relatives) ne permettent pas de
  // mesurer un âge absolu : seule la fraîcheur relative est contrôlée.
  if (timestamp < MIN_EPOCH_TIMESTAMP_MS) return false;
  if (!Number.isFinite(nowMs)) return false;
  return nowMs - timestamp > maxAgeMs;
}

export function isGpsSampleOutOfOrder(
  previousTimestamp: number | null,
  nextTimestamp: unknown,
): boolean {
  if (previousTimestamp === null) return false;
  if (typeof nextTimestamp !== 'number' || !Number.isFinite(nextTimestamp) || nextTimestamp <= 0) {
    return false;
  }
  return nextTimestamp < previousTimestamp;
}

export function isPlausibleGpsMove(
  previous: MapCoords,
  next: MapCoords,
  elapsedMs: number | null,
  maxSpeedMetersPerSecond: number = MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND,
): boolean {
  if (
    elapsedMs === null ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs <= 0 ||
    !isValidCoords(previous) ||
    !isValidCoords(next)
  ) {
    // Sans intervalle de temps fiable (horodatages identiques ou absents), on
    // ne peut pas conclure à une téléportation : le relevé reste accepté.
    return true;
  }
  const distance = haversineDistanceMeters(previous, next);
  const windowSeconds = Math.max(elapsedMs / 1000, MIN_GPS_MOVE_WINDOW_SECONDS);
  return distance <= maxSpeedMetersPerSecond * windowSeconds;
}

export function deriveGpsSpeedMetersPerSecond(
  distanceMeters: number,
  elapsedMs: number | null,
): number | null {
  if (
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0 ||
    elapsedMs === null ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 50
  ) {
    return null;
  }
  return sanitizeGpsSpeedMetersPerSecond(distanceMeters / (elapsedMs / 1000));
}

export function isOverspeeding(
  speedMetersPerSecond: number | null | undefined,
  speedLimitKmh: number | null | undefined,
  toleranceKmh: number = SPEED_LIMIT_TOLERANCE_KMH,
): boolean {
  if (
    typeof speedMetersPerSecond !== 'number' ||
    !Number.isFinite(speedMetersPerSecond) ||
    speedMetersPerSecond < 0
  ) {
    return false;
  }
  const limit = normalizeSpeedLimitKmh(speedLimitKmh);
  if (limit === null) return false;
  return speedMetersPerSecond * 3.6 > limit + Math.max(0, toleranceKmh);
}

function isBeyondDestinationCorridor(
  position: MapCoords,
  geometry: readonly MapCoords[],
  lateralToleranceMeters: number,
  maxOvershootMeters: number,
): boolean {
  if (geometry.length < 2) return false;
  const end = geometry[geometry.length - 1];
  const start = geometry[geometry.length - 2];
  if (!isValidCoords(start) || !isValidCoords(end) || !isValidCoords(position)) return false;
  if (haversineDistanceMeters(end, position) > maxOvershootMeters) return false;

  const referenceLat = toRadians((start.lat + end.lat + position.lat) / 3);
  const cosLat = Math.cos(referenceLat) || 1;
  const dirX = (end.lon - start.lon) * cosLat;
  const dirY = end.lat - start.lat;
  const length = Math.hypot(dirX, dirY);
  if (length <= 0) return false;
  const relX = (position.lon - end.lon) * cosLat;
  const relY = position.lat - end.lat;
  const along = (relX * dirX + relY * dirY) / length;
  if (along <= 0) return false;
  const lateral = Math.abs(relX * dirY - relY * dirX) / length;
  const alongMeters = along * METERS_PER_DEGREE;
  const lateralMeters = lateral * METERS_PER_DEGREE;
  return alongMeters > 0 && alongMeters <= maxOvershootMeters && lateralMeters <= lateralToleranceMeters;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function normalizeBearing(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  return ((degrees % 360) + 360) % 360;
}

export function haversineDistanceMeters(a: MapCoords, b: MapCoords): number {
  if (!isValidCoords(a) || !isValidCoords(b)) return 0;
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDegrees(a: MapCoords, b: MapCoords): number {
  if (!isValidCoords(a) || !isValidCoords(b)) return 0;
  if (a.lat === b.lat && a.lon === b.lon) return 0;
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const dLon = toRadians(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeBearing((Math.atan2(y, x) * 180) / Math.PI);
}

/** Écart angulaire minimal dans [0, 180] entre deux caps en degrés. */
export function angularDistanceDegrees(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

/**
 * Cap du segment d'itinéraire contenant la position (`geometry[i] → geometry[i+1]`).
 * Retourne null pour un index invalide ou un segment dégénéré.
 */
export function resolveRouteBearingAtSegment(
  geometry: readonly MapCoords[],
  segmentIndex: number,
): number | null {
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  if (
    !Number.isInteger(segmentIndex) ||
    segmentIndex < 0 ||
    segmentIndex >= geometry.length - 1
  ) {
    return null;
  }
  const start = geometry[segmentIndex];
  const end = geometry[segmentIndex + 1];
  if (!isValidCoords(start) || !isValidCoords(end)) return null;
  if (haversineDistanceMeters(start, end) < 0.01) return null;
  return bearingDegrees(start, end);
}

export interface WrongWayOptions {
  angleThresholdDegrees?: number;
  minSpeedMetersPerSecond?: number;
}

/**
 * Indique si le cap de l'utilisateur est à contre-sens de l'itinéraire.
 * Exige un cap, une direction d'itinéraire et une vitesse exploitables ; un
 * utilisateur à l'arrêt (cap GPS arbitraire) n'est jamais considéré à contresens.
 */
export function isWrongWayHeading(
  routeBearingDegrees: number | null | undefined,
  headingDegrees: number | null | undefined,
  speedMetersPerSecond: number | null | undefined,
  options: WrongWayOptions = {},
): boolean {
  if (
    typeof routeBearingDegrees !== 'number' ||
    !Number.isFinite(routeBearingDegrees) ||
    typeof headingDegrees !== 'number' ||
    !Number.isFinite(headingDegrees) ||
    typeof speedMetersPerSecond !== 'number' ||
    !Number.isFinite(speedMetersPerSecond)
  ) {
    return false;
  }
  const minSpeed = Math.max(
    0,
    options.minSpeedMetersPerSecond ?? DEFAULT_WRONG_WAY_MIN_SPEED_METERS_PER_SECOND,
  );
  if (speedMetersPerSecond < minSpeed) return false;
  const threshold = Math.min(
    180,
    Math.max(90, options.angleThresholdDegrees ?? DEFAULT_WRONG_WAY_ANGLE_DEGREES),
  );
  return angularDistanceDegrees(headingDegrees, routeBearingDegrees) >= threshold;
}

export type DirectionCoherenceStatus = 'unknown' | 'aligned' | 'deviating' | 'wrong-way';

export interface DirectionCoherenceInput {
  headingDegrees?: number | null;
  routeBearingDegrees?: number | null;
  mapBearingDegrees?: number | null;
  speedMetersPerSecond?: number | null;
}

export interface DirectionCoherenceOptions {
  alignedMaxDegrees?: number;
  wrongWayMinDegrees?: number;
  wrongWayMinSpeedMetersPerSecond?: number;
}

export interface DirectionCoherence {
  status: DirectionCoherenceStatus;
  /** Écart angulaire minimal dans [0, 180] entre cap utilisateur et itinéraire. */
  angleDegrees: number | null;
  /** Orientation de la flèche utilisateur dans le repère de la carte (0° = haut). */
  userArrowDegrees: number | null;
  /** Orientation de la flèche de l'itinéraire dans le repère de la carte. */
  routeArrowDegrees: number | null;
}

/**
 * Résume la cohérence entre la direction prise par l'utilisateur et la
 * direction recommandée par l'itinéraire, avec des flèches exprimées dans le
 * repère de la carte (rotation par le bearing courant).
 */
export function resolveDirectionCoherence(
  input: DirectionCoherenceInput,
  options: DirectionCoherenceOptions = {},
): DirectionCoherence {
  const heading = input.headingDegrees;
  const routeBearing = input.routeBearingDegrees;
  if (
    typeof heading !== 'number' ||
    !Number.isFinite(heading) ||
    typeof routeBearing !== 'number' ||
    !Number.isFinite(routeBearing)
  ) {
    return {
      status: 'unknown',
      angleDegrees: null,
      userArrowDegrees: null,
      routeArrowDegrees: null,
    };
  }
  const mapBearing =
    typeof input.mapBearingDegrees === 'number' && Number.isFinite(input.mapBearingDegrees)
      ? input.mapBearingDegrees
      : 0;
  const angleDegrees = angularDistanceDegrees(heading, routeBearing);
  const alignedMax = Math.min(
    180,
    Math.max(0, options.alignedMaxDegrees ?? DEFAULT_DIRECTION_ALIGNED_MAX_DEGREES),
  );
  const wrongWayMin = Math.min(
    180,
    Math.max(90, options.wrongWayMinDegrees ?? DEFAULT_WRONG_WAY_ANGLE_DEGREES),
  );
  const wrongWay = isWrongWayHeading(routeBearing, heading, input.speedMetersPerSecond, {
    angleThresholdDegrees: wrongWayMin,
    minSpeedMetersPerSecond: options.wrongWayMinSpeedMetersPerSecond,
  });
  const status: DirectionCoherenceStatus = wrongWay
    ? 'wrong-way'
    : angleDegrees <= alignedMax
      ? 'aligned'
      : 'deviating';
  return {
    status,
    angleDegrees,
    userArrowDegrees: normalizeBearing(heading - mapBearing),
    routeArrowDegrees: normalizeBearing(routeBearing - mapBearing),
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Normalise le cap fourni par un relevé GPS.
 * Retourne null quand le cap est absent, non fini ou négatif (inutilisable).
 */
export function normalizeSampleHeading(raw: number | null | undefined): number | null {
  if (!isFiniteNumber(raw) || raw < 0) return null;
  return normalizeBearing(raw);
}

/**
 * Résout le cap de navigation à afficher.
 *
 * Ordre de priorité :
 * 1. Cap GPS s'il est fini et ≥ 0 (référence de l'appareil).
 * 2. Cap dérivé du mouvement réel (position précédente → nouvelle) si le
 *    déplacement est significatif (≥ minMovementMeters).
 * 3. Dernier cap connu, conservé tel quel : jamais de réinitialisation à 0°
 *    intempestive lors d'un tournant ou d'un relevé sans cap.
 */
export function resolveNavigationHeading(
  sampleHeading: number | null | undefined,
  previous: MapCoords | null,
  nextPosition: MapCoords,
  lastKnownHeading: number | null,
  minMovementMeters: number = MIN_MOVEMENT_FOR_HEADING_METERS,
): number | null {
  const gpsHeading = normalizeSampleHeading(sampleHeading);
  if (gpsHeading !== null) return gpsHeading;

  if (
    previous &&
    haversineDistanceMeters(previous, nextPosition) >= minMovementMeters
  ) {
    return bearingDegrees(previous, nextPosition);
  }

  return lastKnownHeading;
}

export function computeCumulativeDistances(geometry: readonly MapCoords[]): number[] {
  if (!Array.isArray(geometry) || geometry.length === 0) return [];
  const cumulative: number[] = [0];
  for (let i = 1; i < geometry.length; i += 1) {
    const previous = cumulative[i - 1];
    cumulative.push(previous + haversineDistanceMeters(geometry[i - 1], geometry[i]));
  }
  return cumulative;
}

interface SegmentProjection {
  point: MapCoords;
  t: number;
}

function projectOnSegment(point: MapCoords, start: MapCoords, end: MapCoords): SegmentProjection {
  const referenceLat = toRadians((start.lat + end.lat + point.lat) / 3);
  const cosLat = Math.cos(referenceLat) || 1;
  const ax = start.lon * cosLat;
  const ay = start.lat;
  const bx = end.lon * cosLat;
  const by = end.lat;
  const px = point.lon * cosLat;
  const py = point.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  let t = 0;
  if (lengthSquared > 0) {
    t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1);
  }
  return {
    point: {
      lat: start.lat + (end.lat - start.lat) * t,
      lon: start.lon + (end.lon - start.lon) * t,
    },
    t,
  };
}

export interface RouteProjection {
  point: MapCoords;
  distanceMeters: number;
  progressMeters: number;
  segmentIndex: number;
  geometryIndex: number;
}

export function projectOnRoute(
  point: MapCoords,
  geometry: readonly MapCoords[],
): RouteProjection | null {
  if (!isValidCoords(point) || !Array.isArray(geometry) || geometry.length === 0) return null;
  const first = geometry[0];
  if (!isValidCoords(first)) return null;
  if (geometry.length === 1) {
    return {
      point: { ...first },
      distanceMeters: haversineDistanceMeters(point, first),
      progressMeters: 0,
      segmentIndex: 0,
      geometryIndex: 0,
    };
  }

  const cumulative = computeCumulativeDistances(geometry);
  let best: RouteProjection | null = null;
  for (let i = 0; i < geometry.length - 1; i += 1) {
    const start = geometry[i];
    const end = geometry[i + 1];
    if (!isValidCoords(start) || !isValidCoords(end)) continue;
    const projection = projectOnSegment(point, start, end);
    const distanceMeters = haversineDistanceMeters(point, projection.point);
    const segmentLength = cumulative[i + 1] - cumulative[i];
    const progressMeters = cumulative[i] + segmentLength * projection.t;
    if (!best || distanceMeters < best.distanceMeters) {
      best = {
        point: projection.point,
        distanceMeters,
        progressMeters,
        segmentIndex: i,
        geometryIndex: i + 1,
      };
    }
  }
  return best;
}

/**
 * Normalise défensivement les portions de limitation de vitesse d'un itinéraire
 * (indices bornés à la géométrie, limites valides ≤ 300 km/h, tri par début).
 */
export function normalizeRouteSpeedLimits(
  ranges: readonly RouteSpeedLimitRange[] | undefined,
  geometryLength: number,
): RouteSpeedLimitRange[] {
  if (!Array.isArray(ranges) || geometryLength < 2) return [];
  const maxIndex = geometryLength - 1;
  const normalized: RouteSpeedLimitRange[] = [];
  for (const raw of ranges) {
    if (!raw || typeof raw !== 'object') continue;
    const limit = normalizeSpeedLimitKmh(raw.speedLimitKmh);
    if (limit === null) continue;
    if (
      typeof raw.startGeometryIndex !== 'number' ||
      !Number.isFinite(raw.startGeometryIndex) ||
      typeof raw.endGeometryIndex !== 'number' ||
      !Number.isFinite(raw.endGeometryIndex)
    ) {
      continue;
    }
    const start = clamp(Math.trunc(raw.startGeometryIndex), 0, maxIndex);
    const end = clamp(Math.trunc(raw.endGeometryIndex), 0, maxIndex);
    if (end <= start) continue;
    normalized.push({ startGeometryIndex: start, endGeometryIndex: end, speedLimitKmh: limit });
  }
  normalized.sort(
    (a, b) =>
      a.startGeometryIndex - b.startGeometryIndex || a.endGeometryIndex - b.endGeometryIndex,
  );
  return normalized;
}

/**
 * Résout la limitation de vitesse applicable au segment courant (index du segment
 * `geometry[i] → geometry[i+1]`) : portion explicite couvrant le segment, sinon
 * dernière portion connue de l'étape courante, sinon limitation de l'étape.
 */
export function resolveCurrentSpeedLimitKmh(
  step: Pick<RouteStep, 'geometryIndex' | 'speedLimitKmh'> | null,
  speedLimits: readonly RouteSpeedLimitRange[] | undefined,
  segmentIndex: number,
  geometryLength: number,
): number | null {
  const stepLimit = normalizeSpeedLimitKmh(step?.speedLimitKmh);
  const ranges = normalizeRouteSpeedLimits(speedLimits, geometryLength);
  if (ranges.length > 0 && Number.isInteger(segmentIndex) && segmentIndex >= 0) {
    let fallback: number | null = null;
    const stepStart = Math.max(0, step?.geometryIndex ?? 0);
    for (const range of ranges) {
      if (range.startGeometryIndex <= segmentIndex && segmentIndex < range.endGeometryIndex) {
        return range.speedLimitKmh;
      }
      if (
        range.endGeometryIndex <= segmentIndex &&
        range.endGeometryIndex >= stepStart &&
        (fallback === null || range.endGeometryIndex >= stepStart)
      ) {
        fallback = range.speedLimitKmh;
      }
    }
    if (fallback !== null) return fallback;
  }
  return stepLimit;
}

export function createFallbackStep(route: NavigationRoute): RouteStep {
  const geometryLength = Array.isArray(route.geometry) ? route.geometry.length : 0;
  return {
    index: 0,
    instruction: fr.navigation.fallbackInstruction,
    verbalInstruction: fr.navigation.fallbackVerbalInstruction,
    distanceMeters: Math.max(0, Math.round(route.distanceMeters || 0)),
    durationSeconds: Math.max(0, Math.round(route.durationSeconds || 0)),
    geometryIndex: 0,
    endGeometryIndex: Math.max(0, geometryLength - 1),
    streetNames: [],
    maneuverType: 0,
    roundaboutExitCount: null,
    lanes: [],
    speedLimitKmh: null,
  };
}

function isRenderableLane(lane: unknown): lane is RouteLane {
  if (!lane || typeof lane !== 'object') return false;
  const candidate = lane as Partial<RouteLane>;
  return (
    Array.isArray(candidate.directions) &&
    candidate.directions.some(direction => typeof direction === 'string' && direction.trim() !== '')
  );
}

function normalizeStep(
  raw: RouteStep,
  index: number,
  geometryLength: number,
): RouteStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const instruction = typeof raw.instruction === 'string' ? raw.instruction.trim() : '';
  if (!instruction) return null;
  const verbalInstruction =
    typeof raw.verbalInstruction === 'string' && raw.verbalInstruction.trim() !== ''
      ? raw.verbalInstruction.trim()
      : instruction;
  const maxIndex = Math.max(0, geometryLength - 1);
  const rawStart =
    typeof raw.geometryIndex === 'number' && Number.isFinite(raw.geometryIndex)
      ? Math.trunc(raw.geometryIndex)
      : 0;
  const rawEnd =
    typeof raw.endGeometryIndex === 'number' && Number.isFinite(raw.endGeometryIndex)
      ? Math.trunc(raw.endGeometryIndex)
      : rawStart;
  const geometryIndex = clamp(rawStart, 0, maxIndex);
  const endGeometryIndex = clamp(Math.max(rawStart, rawEnd), geometryIndex, maxIndex);
  const lanes = Array.isArray(raw.lanes)
    ? raw.lanes.filter(isRenderableLane).map(lane => ({
        directions: lane.directions
          .filter(direction => typeof direction === 'string')
          .map(direction => direction.trim())
          .filter(direction => direction.length > 0),
        valid: lane.valid === true,
        active: lane.active === true,
      }))
    : [];

  return {
    index,
    instruction,
    verbalInstruction,
    distanceMeters:
      typeof raw.distanceMeters === 'number' &&
      Number.isFinite(raw.distanceMeters) &&
      raw.distanceMeters >= 0
        ? Math.round(raw.distanceMeters)
        : 0,
    durationSeconds:
      typeof raw.durationSeconds === 'number' &&
      Number.isFinite(raw.durationSeconds) &&
      raw.durationSeconds >= 0
        ? Math.round(raw.durationSeconds)
        : 0,
    geometryIndex,
    endGeometryIndex,
    streetNames: Array.isArray(raw.streetNames)
      ? raw.streetNames
          .filter(name => typeof name === 'string')
          .map(name => name.trim())
          .filter(name => name.length > 0)
      : [],
    maneuverType:
      typeof raw.maneuverType === 'number' &&
      Number.isInteger(raw.maneuverType) &&
      raw.maneuverType >= 0
        ? raw.maneuverType
        : 0,
    roundaboutExitCount:
      typeof raw.roundaboutExitCount === 'number' &&
      Number.isInteger(raw.roundaboutExitCount) &&
      raw.roundaboutExitCount >= 0
        ? raw.roundaboutExitCount
        : null,
    lanes,
    speedLimitKmh: normalizeSpeedLimitKmh(raw.speedLimitKmh),
  };
}

export function resolveNavigationSteps(route: NavigationRoute): RouteStep[] {
  const geometryLength = Array.isArray(route.geometry) ? route.geometry.length : 0;
  const rawSteps = Array.isArray(route.steps) ? route.steps : [];
  const normalized: Array<{ step: RouteStep; order: number }> = [];
  rawSteps.forEach((raw, order) => {
    const step = normalizeStep(raw, order, geometryLength);
    if (step) normalized.push({ step, order });
  });
  if (normalized.length === 0) {
    return [createFallbackStep(route)];
  }
  normalized.sort((a, b) => {
    if (a.step.geometryIndex !== b.step.geometryIndex) {
      return a.step.geometryIndex - b.step.geometryIndex;
    }
    return a.order - b.order;
  });
  return normalized.map((entry, index) => ({ ...entry.step, index }));
}

function createNeutralState(
  route: NavigationRoute,
  position: MapCoords,
  steps: readonly RouteStep[],
  hasFix: boolean,
): NavigationState {
  const first = steps[0] ?? null;
  const next = steps[1] ?? null;
  return {
    hasFix,
    position: isValidCoords(position) ? { ...position } : { lat: 0, lon: 0 },
    progressMeters: 0,
    remainingMeters: Math.max(0, route.distanceMeters || 0),
    remainingDurationSeconds: Math.max(0, Math.round(route.durationSeconds || 0)),
    progressRatio: 0,
    distanceFromRouteMeters: hasFix ? Number.POSITIVE_INFINITY : 0,
    snappedPoint: null,
    segmentIndex: -1,
    steps,
    currentStepIndex: 0,
    currentStep: first,
    nextStep: next,
    distanceToNextStepMeters: 0,
    speedLimitKmh: normalizeSpeedLimitKmh(first?.speedLimitKmh),
    routeBearingDegrees: null,
    offRoute: false,
    arrived: false,
    routeLengthMeters: 0,
  };
}

export function computeNavigationState(
  route: NavigationRoute,
  position: MapCoords,
  options: NavigationStateOptions = {},
): NavigationState {
  const prepared = prepareNavigationRoute(route);
  const steps = prepared.steps;
  if (!isValidCoords(position)) {
    return createNeutralState(route, position, steps, false);
  }

  const geometry = prepared.geometry;
  const geometryLength = geometry.length;
  const routeLengthMeters = prepared.routeLengthMeters;
  const projection = prepared.project(position);

  if (!projection || geometryLength === 0) {
    return { ...createNeutralState(route, position, steps, true), offRoute: false };
  }

  const stepStartMeters = prepared.stepStartMeters;
  const stepEndMeters = prepared.stepEndMeters;

  const offRouteThreshold = options.offRouteThresholdMeters ?? DEFAULT_OFF_ROUTE_THRESHOLD_METERS;
  const arrivalThreshold = options.arrivalThresholdMeters ?? DEFAULT_ARRIVAL_THRESHOLD_METERS;
  const maxOvershoot = options.arrivalOvershootMeters ?? DEFAULT_ARRIVAL_OVERSHOOT_METERS;
  const overshoot = isBeyondDestinationCorridor(
    position,
    geometry,
    Math.max(offRouteThreshold, arrivalThreshold),
    maxOvershoot,
  );

  const clampedProgress = clamp(projection.progressMeters, 0, Math.max(0, routeLengthMeters));
  const progressMeters = overshoot ? Math.max(0, routeLengthMeters) : clampedProgress;
  const effectiveLength = routeLengthMeters > 0 ? routeLengthMeters : Math.max(0, route.distanceMeters || 0);
  const remainingMeters = overshoot ? 0 : Math.max(0, effectiveLength - progressMeters);
  const progressRatio = overshoot
    ? 1
    : effectiveLength > 0
      ? clamp(progressMeters / effectiveLength, 0, 1)
      : 0;

  let currentStepIndex = 0;
  for (let i = 0; i < steps.length; i += 1) {
    if (stepStartMeters[i] <= progressMeters + 0.5) {
      currentStepIndex = i;
    } else {
      break;
    }
  }
  const currentStep = steps[currentStepIndex] ?? null;
  const nextStep = steps[currentStepIndex + 1] ?? null;
  const distanceToNextStepMeters = nextStep
    ? Math.max(0, stepStartMeters[currentStepIndex + 1] - progressMeters)
    : 0;

  let remainingDuration = 0;
  for (let i = currentStepIndex; i < steps.length; i += 1) {
    const step = steps[i];
    if (i === currentStepIndex) {
      const start = stepStartMeters[i];
      const end = stepEndMeters[i];
      const span = end - start;
      const fraction =
        span > 0
          ? clamp((end - progressMeters) / span, 0, 1)
          : remainingMeters <= 0
            ? 0
            : 1;
      remainingDuration += step.durationSeconds * fraction;
    } else {
      remainingDuration += step.durationSeconds;
    }
  }

  const offRoute = overshoot ? false : projection.distanceMeters > offRouteThreshold;
  const arrived =
    geometryLength > 0 &&
    (overshoot ||
      (remainingMeters <= arrivalThreshold &&
        projection.distanceMeters <= Math.max(offRouteThreshold, arrivalThreshold)));

  return {
    hasFix: true,
    position: { ...position },
    progressMeters,
    remainingMeters,
    remainingDurationSeconds: Math.max(0, Math.round(remainingDuration)),
    progressRatio,
    distanceFromRouteMeters: projection.distanceMeters,
    snappedPoint: projection.point,
    segmentIndex: projection.segmentIndex,
    steps,
    currentStepIndex,
    currentStep,
    nextStep,
    distanceToNextStepMeters,
    speedLimitKmh: resolveCurrentSpeedLimitKmh(
      currentStep,
      route.speedLimits,
      projection.segmentIndex,
      geometryLength,
    ),
    routeBearingDegrees: resolveRouteBearingAtSegment(geometry, projection.segmentIndex),
    offRoute,
    arrived,
    routeLengthMeters,
  };
}

export type VoiceAnnouncementKind = 'start' | 'far' | 'near' | 'now' | 'arrival';

export interface VoiceAnnouncement {
  kind: VoiceAnnouncementKind;
  stepIndex: number | null;
  text: string;
}

export interface VoiceAnnouncementState {
  started: boolean;
  lastStepIndex: number | null;
  lastKindRank: number;
  arrivalAnnounced: boolean;
}

export interface VoiceAnnouncementResult {
  announcement: VoiceAnnouncement | null;
  state: VoiceAnnouncementState;
}

export function createVoiceAnnouncementState(started = false): VoiceAnnouncementState {
  return {
    started,
    lastStepIndex: null,
    lastKindRank: 0,
    arrivalAnnounced: false,
  };
}

export function stripDistancePrefix(text: string): string {
  return text
    .trim()
    .replace(
      /^Dans\s+\d+(?:[.,]\d+)?\s*(?:mètres?|m|kilomètres?|km)\s*,?\s*/i,
      '',
    )
    .replace(/^Puis\s+/i, '')
    .trim();
}

function lowerFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function upperFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatSpokenDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '10';
  if (meters < 100) {
    return String(Math.max(10, Math.round(meters / 10) * 10));
  }
  return String(clamp(Math.round(meters / 50) * 50, 50, 500));
}

export function buildVoiceInstructionText(
  step: Pick<RouteStep, 'instruction' | 'verbalInstruction'>,
  kind: 'far' | 'near' | 'now',
  distanceMeters: number,
): string {
  const raw = stripDistancePrefix(step.verbalInstruction || step.instruction);
  const base = raw || fr.navigation.fallbackVerbalInstruction;
  if (kind === 'now') {
    return upperFirst(lowerFirst(base));
  }
  return fr.navigation.voice.distanceAnnouncement
    .replace('{distance}', formatSpokenDistance(distanceMeters))
    .replace('{instruction}', lowerFirst(base));
}

export function buildStartInstruction(route: NavigationRoute): string {
  const steps = resolveNavigationSteps(route);
  const first = steps[0];
  return first?.verbalInstruction || first?.instruction || fr.navigation.voice.start;
}

export function selectVoiceAnnouncement(
  nav: NavigationState,
  state: VoiceAnnouncementState,
): VoiceAnnouncementResult {
  if (!state.started) {
    const step = nav.currentStep;
    const text = step
      ? step.verbalInstruction || step.instruction
      : fr.navigation.voice.start;
    return {
      announcement: {
        kind: 'start',
        stepIndex: step?.index ?? null,
        text,
      },
      state: { ...state, started: true },
    };
  }

  if (nav.arrived) {
    if (state.arrivalAnnounced) {
      return { announcement: null, state };
    }
    return {
      announcement: {
        kind: 'arrival',
        stepIndex: nav.nextStep?.index ?? nav.currentStep?.index ?? null,
        text: fr.navigation.voice.arrival,
      },
      state: {
        ...state,
        arrivalAnnounced: true,
        lastStepIndex: null,
        lastKindRank: 0,
      },
    };
  }

  const nextStep = nav.nextStep;
  if (!nextStep || nextStep.maneuverType === 4) {
    return { announcement: null, state };
  }

  const distance = nav.distanceToNextStepMeters;
  let kind: 'far' | 'near' | 'now' | null = null;
  let rank = 0;
  if (distance <= VOICE_NOW_THRESHOLD_METERS) {
    kind = 'now';
    rank = 3;
  } else if (distance <= VOICE_NEAR_THRESHOLD_METERS) {
    kind = 'near';
    rank = 2;
  } else if (distance <= VOICE_FAR_THRESHOLD_METERS) {
    kind = 'far';
    rank = 1;
  }

  if (!kind) {
    return { announcement: null, state };
  }
  if (state.lastStepIndex === nextStep.index && state.lastKindRank >= rank) {
    return { announcement: null, state };
  }

  return {
    announcement: {
      kind,
      stepIndex: nextStep.index,
      text: buildVoiceInstructionText(nextStep, kind, distance),
    },
    state: {
      ...state,
      lastStepIndex: nextStep.index,
      lastKindRank: rank,
    },
  };
}

