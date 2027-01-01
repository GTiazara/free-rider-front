import { prepareNavigationRoute } from '@/services/geo/preparedRoute';
import type { MapCoords } from '@/types/geo';
import type { RouteOption, RouteProfile } from '@/types/routing';
import { isValidMapCoords } from '@/utils/navigation';

/** Intervalle réel entre deux relevés simulés (ms). */
export const SIMULATION_TICK_INTERVAL_MS = 200;
/** Accélération temporelle minimale : ×1 = temps réel. */
export const MIN_SIMULATION_TIME_SCALE = 1;
/** Accélération temporelle maximale sélectionnable (×10). */
export const MAX_SIMULATION_TIME_SCALE = 10;
/** Accélération temporelle par défaut : simulation en temps réel (×1). */
export const DEFAULT_SIMULATION_TIME_SCALE = 1;
/** Multiplicateurs proposés dans le sélecteur de vitesse de simulation. */
export const SIMULATION_TIME_SCALE_OPTIONS: readonly number[] = Array.from(
  { length: MAX_SIMULATION_TIME_SCALE - MIN_SIMULATION_TIME_SCALE + 1 },
  (_, index) => MIN_SIMULATION_TIME_SCALE + index,
);
/** Précision GPS simulée (m), réaliste pour un téléphone en mouvement. */
export const SIMULATION_GPS_ACCURACY_METERS = 8;
/**
 * Plafond de déplacement réel par seconde (position simulée / temps réel).
 * Reste sous `MAX_PLAUSIBLE_GPS_SPEED_METERS_PER_SECOND` (500 m/s) pour que
 * les relevés simulés ne soient jamais rejetés par le filtre anti-saut GPS.
 */
export const MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND = 450;

/** Borne et arrondit un multiplicateur de simulation entre ×1 et ×10. */
export function normalizeSimulationTimeScale(
  value: unknown,
  fallback: number = DEFAULT_SIMULATION_TIME_SCALE,
): number {
  const candidate =
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
    return DEFAULT_SIMULATION_TIME_SCALE;
  }
  return Math.min(
    MAX_SIMULATION_TIME_SCALE,
    Math.max(MIN_SIMULATION_TIME_SCALE, Math.round(candidate)),
  );
}

const DEFAULT_SPEED_KMH_BY_PROFILE: Record<RouteProfile, number> = {
  car: 50,
  motorcycle: 50,
  bicycle: 18,
  pedestrian: 5,
};

const MAX_SPEED_KMH_BY_PROFILE: Record<RouteProfile, number> = {
  car: 130,
  motorcycle: 130,
  bicycle: 30,
  pedestrian: 6,
};

const ACCELERATION_MPS2_BY_PROFILE: Record<RouteProfile, number> = {
  car: 2.5,
  motorcycle: 3,
  bicycle: 1.2,
  pedestrian: 1,
};

export interface NavigationSimulationSample {
  position: MapCoords;
  heading: number;
  speedMetersPerSecond: number;
  accuracyMeters: number;
  /** Distance parcourue depuis le départ (m). */
  travelledMeters: number;
  /** Distance totale de l'itinéraire suivie (m). */
  routeLengthMeters: number;
  /** Vrai quand la destination est atteinte. */
  arrived: boolean;
}

export interface NavigationSimulationOptions {
  /** Accélération temporelle souhaitée (×1 = temps réel, bornée à ×10). */
  timeScale?: number;
}

export interface NavigationSimulation {
  readonly routeLengthMeters: number;
  /** Accélération temporelle réellement appliquée (bornée pour rester plausible). */
  readonly timeScale: number;
  /** Durée simulée estimée du trajet (s), avant accélération. */
  readonly estimatedDurationSeconds: number;
  readonly done: boolean;
  /** État courant sans avancer (relevé initial au démarrage). */
  sample(): NavigationSimulationSample;
  /**
   * Modifie l'accélération temporelle en cours de simulation, bornée entre ×1
   * et ×10 ainsi que sous le seuil de plausibilité GPS. Retourne le facteur appliqué.
   */
  setTimeScale(scale: number): number;
  /**
   * Avance la simulation de `realDeltaMs` millisecondes réelles et retourne
   * le relevé correspondant. Une fois arrivé, l'état reste figé à destination.
   */
  advance(realDeltaMs: number): NavigationSimulationSample;
}

interface SpeedZone {
  startMeters: number;
  endMeters: number;
  speedMetersPerSecond: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function resolveProfileDefaultSpeedKmh(route: RouteOption, routeLengthMeters: number): number {
  const profile = route.profile;
  const profileDefault = DEFAULT_SPEED_KMH_BY_PROFILE[profile] ?? 50;
  const profileMax = MAX_SPEED_KMH_BY_PROFILE[profile] ?? 50;
  const distanceMeters = isPositiveFinite(route.distanceMeters)
    ? route.distanceMeters
    : routeLengthMeters;
  const durationSeconds = route.durationSeconds;
  if (isPositiveFinite(distanceMeters) && isPositiveFinite(durationSeconds)) {
    const averageKmh = (distanceMeters / durationSeconds) * 3.6;
    // Une moyenne aberrante (données mockées ou incomplètes) est ignorée au
    // profit d'une allure typique du profil.
    if (averageKmh >= 5 && averageKmh <= profileMax) {
      return averageKmh;
    }
  }
  return profileDefault;
}

/**
 * Construit un générateur pur de relevés GPS simulés le long de la géométrie
 * d'un itinéraire. Aucune dépendance au DOM, au réseau ou à MapLibre : la
 * simulation se contente de produire position, cap, vitesse et précision à
 * partir du temps réel écoulé, comme le ferait un récepteur GPS.
 */
export function createNavigationSimulation(
  route: RouteOption,
  options: NavigationSimulationOptions = {},
): NavigationSimulation | null {
  if (
    !route ||
    !Array.isArray(route.geometry) ||
    route.geometry.length < 2 ||
    !route.geometry.every(isValidMapCoords)
  ) {
    return null;
  }

  // L'itinéraire préparé (mémoïsé par référence) évite de recalculer les
  // distances cumulées et l'index WASM à chaque démarrage de simulation.
  const prepared = prepareNavigationRoute(route);
  const geometry = prepared.geometry;
  const cumulative = prepared.cumulative;
  const routeLengthMeters = prepared.routeLengthMeters;
  if (!isPositiveFinite(routeLengthMeters)) return null;

  const profile = route.profile;
  const defaultSpeedKmh = resolveProfileDefaultSpeedKmh(route, routeLengthMeters);
  const profileMaxKmh = MAX_SPEED_KMH_BY_PROFILE[profile] ?? 50;
  const acceleration = ACCELERATION_MPS2_BY_PROFILE[profile] ?? 2;

  const steps = prepared.steps;
  const stepZones: SpeedZone[] = [];
  for (const step of steps) {
    const startIndex = clamp(step.geometryIndex, 0, geometry.length - 1);
    const endIndex = clamp(step.endGeometryIndex, startIndex, geometry.length - 1);
    const startMeters = cumulative[startIndex] ?? 0;
    const endMeters = cumulative[endIndex] ?? startMeters;
    if (!(endMeters > startMeters)) continue;
    const limitKmh =
      typeof step.speedLimitKmh === 'number' && Number.isFinite(step.speedLimitKmh) && step.speedLimitKmh > 0
        ? step.speedLimitKmh
        : null;
    const targetKmh = clamp(limitKmh ?? defaultSpeedKmh, 1, profileMaxKmh);
    stepZones.push({
      startMeters,
      endMeters,
      speedMetersPerSecond: targetKmh / 3.6,
    });
  }
  const portionZones: SpeedZone[] = [];
  for (const range of prepared.speedLimits) {
    const startIndex = clamp(range.startGeometryIndex, 0, geometry.length - 1);
    const endIndex = clamp(range.endGeometryIndex, startIndex, geometry.length - 1);
    const startMeters = cumulative[startIndex] ?? 0;
    const endMeters = cumulative[endIndex] ?? startMeters;
    if (!(endMeters > startMeters)) continue;
    portionZones.push({
      startMeters,
      endMeters,
      speedMetersPerSecond: clamp(range.speedLimitKmh, 1, profileMaxKmh) / 3.6,
    });
  }
  const speedZones: SpeedZone[] = [...stepZones, ...portionZones];
  const defaultSpeedMetersPerSecond = clamp(defaultSpeedKmh, 1, profileMaxKmh) / 3.6;

  function targetSpeedAt(distanceMeters: number): number {
    // Les portions explicites (limitations par arête) priment sur la limite
    // grossière de l'étape, qui sert de repli pour les zones inconnues.
    const portion = portionZones.find(
      candidate => distanceMeters >= candidate.startMeters && distanceMeters < candidate.endMeters,
    );
    if (portion) return portion.speedMetersPerSecond;
    const zone = stepZones.find(
      candidate => distanceMeters >= candidate.startMeters && distanceMeters < candidate.endMeters,
    );
    if (zone) return zone.speedMetersPerSecond;
    // Repli dans un éventuel trou entre étapes : dernière zone commencée.
    let previous: SpeedZone | null = null;
    for (const candidate of speedZones) {
      if (candidate.startMeters <= distanceMeters) previous = candidate;
    }
    return previous?.speedMetersPerSecond ?? defaultSpeedMetersPerSecond;
  }

  const maxTargetSpeed = Math.max(
    defaultSpeedMetersPerSecond,
    ...speedZones.map(zone => zone.speedMetersPerSecond),
  );
  const maxSafeTimeScale =
    maxTargetSpeed > 0
      ? MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND / maxTargetSpeed
      : MAX_SIMULATION_TIME_SCALE;
  function boundTimeScale(scale: number): number {
    const normalized = normalizeSimulationTimeScale(scale);
    return Math.max(
      MIN_SIMULATION_TIME_SCALE,
      Math.min(normalized, MAX_SIMULATION_TIME_SCALE, maxSafeTimeScale),
    );
  }
  let timeScale = boundTimeScale(options.timeScale ?? DEFAULT_SIMULATION_TIME_SCALE);
  function setTimeScale(scale: number): number {
    timeScale = boundTimeScale(scale);
    return timeScale;
  }

  let estimatedDurationSeconds = 0;
  for (let index = 0; index < cumulative.length - 1; index += 1) {
    const length = Math.max(0, cumulative[index + 1] - cumulative[index]);
    if (length <= 0) continue;
    const midpoint = cumulative[index] + length / 2;
    estimatedDurationSeconds += length / targetSpeedAt(midpoint);
  }
  if (estimatedDurationSeconds <= 0) {
    estimatedDurationSeconds = routeLengthMeters / defaultSpeedMetersPerSecond;
  }

  function locate(distanceMeters: number): { position: MapCoords; heading: number } {
    // Localisation déléguée à l'index préparé (WASM avec fallback JS).
    const located = prepared.locate(distanceMeters);
    return { position: located.position, heading: located.heading };
  }

  let travelledMeters = 0;
  let currentSpeed = 0;
  let arrived = false;

  function buildSample(): NavigationSimulationSample {
    const { position, heading } = locate(travelledMeters);
    return {
      position,
      heading,
      speedMetersPerSecond: currentSpeed,
      accuracyMeters: SIMULATION_GPS_ACCURACY_METERS,
      travelledMeters,
      routeLengthMeters,
      arrived,
    };
  }

  function advance(realDeltaMs: number): NavigationSimulationSample {
    if (arrived) return buildSample();
    const safeDeltaMs =
      typeof realDeltaMs === 'number' && Number.isFinite(realDeltaMs) && realDeltaMs > 0
        ? realDeltaMs
        : 0;
    const simulatedDeltaSeconds = (safeDeltaMs / 1000) * timeScale;
    if (simulatedDeltaSeconds <= 0) return buildSample();

    const remainingMeters = Math.max(0, routeLengthMeters - travelledMeters);
    const targetSpeed = targetSpeedAt(travelledMeters);
    const stoppingDistance = (currentSpeed * currentSpeed) / (2 * acceleration);
    // Ralentit progressivement à l'approche de la destination au lieu de
    // s'arrêter net, comme un conducteur réel.
    const desiredSpeed = remainingMeters <= stoppingDistance ? 0 : targetSpeed;
    const maxChange = acceleration * simulatedDeltaSeconds;
    currentSpeed = Math.max(
      0,
      currentSpeed + clamp(desiredSpeed - currentSpeed, -maxChange, maxChange),
    );

    const stepDistance = currentSpeed * simulatedDeltaSeconds;
    if (stepDistance >= remainingMeters) {
      travelledMeters = routeLengthMeters;
      arrived = true;
    } else {
      travelledMeters += stepDistance;
    }
    return buildSample();
  }

  return {
    routeLengthMeters,
    get timeScale() {
      return timeScale;
    },
    estimatedDurationSeconds,
    get done() {
      return arrived;
    },
    sample: buildSample,
    setTimeScale,
    advance,
  };
}
