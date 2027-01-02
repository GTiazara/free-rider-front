import { computed, readonly, ref, shallowRef } from 'vue';
import { fr } from '@/i18n/fr';
import type { GeolocationAdapter } from '@/services/geolocation';
import {
  disposePreparedNavigationRoute,
  prepareNavigationRoute,
} from '@/services/geo/preparedRoute';
import {
  createNavigationStorage,
  type NavigationSnapshot,
  type NavigationStorage,
} from '@/services/navigationStorage';
import { RoutingApiError, type RoutingClient } from '@/services/routing';
import { createScreenWakeLock, type ScreenWakeLock } from '@/services/screenWakeLock';
import { createVoiceGuidance, type VoiceGuidance } from '@/services/voiceGuidance';
import type {
  GeolocationSample,
  GeolocationWatchHandle,
  GeolocationWatchOptions,
  GnssQuality,
  MapCoords,
  SpeedConfidence,
  SpeedSource,
} from '@/types/geo';
import {
  classifyGnssQuality,
  createGnssPositionFilter,
  createSpeedEstimator,
} from '@/utils/gnssPrecision';
import {
  isRouteTrafficApplicable,
  type NavigationRoutingContext,
  type RouteDestination,
  type RouteOption,
} from '@/types/routing';
import {
  bearingDegrees,
  buildStartInstruction,
  computeNavigationState,
  createReverseProgressState,
  createVoiceAnnouncementState,
  DEFAULT_ARRIVAL_THRESHOLD_METERS,
  DEFAULT_DIRECTION_DEVIATION_ANGLE_DEGREES,
  DEFAULT_DIRECTION_DEVIATION_CONFIRMATIONS,
  DEFAULT_DIRECTION_DEVIATION_MIN_SPEED_METERS_PER_SECOND,
  DEFAULT_OFF_ROUTE_THRESHOLD_METERS,
  DEFAULT_PROGRESS_BACKWARD_TOLERANCE_METERS,
  DEFAULT_PROGRESS_FORWARD_TOLERANCE_METERS,
  DEFAULT_REVERSE_PROGRESS_CONFIRMATIONS,
  DEFAULT_REVERSE_PROGRESS_MAX_SPEED_METERS_PER_SECOND,
  DEFAULT_REVERSE_PROGRESS_MIN_REGRESSION_METERS,
  DEFAULT_ROUTE_DRIFT_CONFIRMATIONS,
  DEFAULT_ROUTE_DRIFT_MIN_SPEED_METERS_PER_SECOND,
  DEFAULT_ROUTE_DRIFT_THRESHOLD_METERS,
  deriveGpsSpeedMetersPerSecond,
  GPS_STALE_TIMEOUT_MS,
  haversineDistanceMeters,
  isDirectionDeviatingFromRoute,
  isGpsSampleOutOfOrder,
  isGpsSampleStaleByAge,
  isPlausibleGpsMove,
  isRouteDrifting,
  isWrongWayHeadingOnRoute,
  MAX_GPS_ACCURACY_METERS,
  MIN_MOVEMENT_FOR_HEADING_METERS,
  resolveNavigationHeading,
  resolveRouteBearingCandidatesNearProgress,
  sanitizeGpsAccuracyMeters,
  sanitizeGpsSpeedMetersPerSecond,
  selectVoiceAnnouncement,
  updateReverseProgress,
  type NavigationState,
  type ReverseProgressState,
  type VoiceAnnouncementState,
} from '@/utils/navigation';
import {
  createNavigationSimulation,
  normalizeSimulationTimeScale,
  SIMULATION_TICK_INTERVAL_MS,
  type NavigationSimulation,
} from '@/utils/navigationSimulation';

export type { NavigationRoutingContext } from '@/types/routing';

export type NavigationStatus = 'idle' | 'navigating' | 'recalculating' | 'arrived';
export type NavigationGpsError = 'denied' | 'unavailable' | null;

export interface NavigationStartPayload {
  route: RouteOption;
  destination: RouteDestination;
}

export interface RestoredNavigation {
  context: NavigationRoutingContext;
}

export interface UseNavigationOptions {
  geolocation: GeolocationAdapter;
  routingClient: RoutingClient;
  voice?: VoiceGuidance;
  wakeLock?: ScreenWakeLock;
  storage?: NavigationStorage | null;
  getRoutingContext: () => NavigationRoutingContext;
  now?: () => number;
  offRouteThresholdMeters?: number;
  offRouteConfirmations?: number;
  wrongWayConfirmations?: number;
  wrongWayAngleDegrees?: number;
  wrongWayMinSpeedMetersPerSecond?: number;
  directionDeviationConfirmations?: number;
  directionDeviationAngleDegrees?: number;
  directionDeviationMinSpeedMetersPerSecond?: number;
  routeDriftConfirmations?: number;
  routeDriftThresholdMeters?: number;
  routeDriftMinSpeedMetersPerSecond?: number;
  reverseProgressConfirmations?: number;
  reverseProgressMaxSpeedMetersPerSecond?: number;
  reverseProgressMinRegressionMeters?: number;
  progressBackwardToleranceMeters?: number;
  progressForwardToleranceMeters?: number;
  arrivalThresholdMeters?: number;
  rerouteCooldownMs?: number;
  gpsStaleTimeoutMs?: number;
  watchOptions?: GeolocationWatchOptions;
  simulationTimeScale?: number;
  simulationTickMs?: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function useNavigation(options: UseNavigationOptions) {
  const voice = options.voice ?? createVoiceGuidance();
  const wakeLock = options.wakeLock ?? createScreenWakeLock();
  const storage: NavigationStorage =
    options.storage === undefined
      ? createNavigationStorage()
      : options.storage ?? {
          load: () => null,
          save: () => {},
          flush: () => {},
          clear: () => {},
          dispose: () => {},
        };
  const now = options.now ?? (() => Date.now());
  const offRouteThreshold = options.offRouteThresholdMeters ?? DEFAULT_OFF_ROUTE_THRESHOLD_METERS;
  const arrivalThreshold = options.arrivalThresholdMeters ?? DEFAULT_ARRIVAL_THRESHOLD_METERS;
  const offRouteConfirmations = Math.max(1, Math.trunc(options.offRouteConfirmations ?? 2));
  const wrongWayConfirmations = Math.max(1, Math.trunc(options.wrongWayConfirmations ?? 2));
  const directionDeviationConfirmations = Math.max(
    1,
    Math.trunc(options.directionDeviationConfirmations ?? DEFAULT_DIRECTION_DEVIATION_CONFIRMATIONS),
  );
  const directionDeviationAngleDegrees =
    options.directionDeviationAngleDegrees ?? DEFAULT_DIRECTION_DEVIATION_ANGLE_DEGREES;
  const directionDeviationMinSpeed = Math.max(
    0,
    options.directionDeviationMinSpeedMetersPerSecond ??
      DEFAULT_DIRECTION_DEVIATION_MIN_SPEED_METERS_PER_SECOND,
  );
  const routeDriftConfirmations = Math.max(
    1,
    Math.trunc(options.routeDriftConfirmations ?? DEFAULT_ROUTE_DRIFT_CONFIRMATIONS),
  );
  const routeDriftThreshold = Math.max(
    0,
    options.routeDriftThresholdMeters ?? DEFAULT_ROUTE_DRIFT_THRESHOLD_METERS,
  );
  const routeDriftMinSpeed = Math.max(
    0,
    options.routeDriftMinSpeedMetersPerSecond ?? DEFAULT_ROUTE_DRIFT_MIN_SPEED_METERS_PER_SECOND,
  );
  const reverseProgressConfirmations = Math.max(
    1,
    Math.trunc(options.reverseProgressConfirmations ?? DEFAULT_REVERSE_PROGRESS_CONFIRMATIONS),
  );
  const reverseProgressMaxSpeed = Math.max(
    0,
    options.reverseProgressMaxSpeedMetersPerSecond ??
      DEFAULT_REVERSE_PROGRESS_MAX_SPEED_METERS_PER_SECOND,
  );
  const reverseProgressMinRegression = Math.max(
    0,
    options.reverseProgressMinRegressionMeters ?? DEFAULT_REVERSE_PROGRESS_MIN_REGRESSION_METERS,
  );
  const progressBackwardTolerance = Math.max(
    0,
    options.progressBackwardToleranceMeters ?? DEFAULT_PROGRESS_BACKWARD_TOLERANCE_METERS,
  );
  const progressForwardTolerance = Math.max(
    0,
    options.progressForwardToleranceMeters ?? DEFAULT_PROGRESS_FORWARD_TOLERANCE_METERS,
  );
  const rerouteCooldownMs = Math.max(0, options.rerouteCooldownMs ?? 4000);
  const gpsStaleTimeoutMs = Math.max(50, options.gpsStaleTimeoutMs ?? GPS_STALE_TIMEOUT_MS);
  const baseSimulationTimeScale = normalizeSimulationTimeScale(options.simulationTimeScale);

  const status = ref<NavigationStatus>('idle');
  // `shallowRef` conserve l'identité brute de l'itinéraire : la mémoïsation
  // de l'itinéraire préparé (WeakMap) et la libération de son index WASM
  // restent cohérentes entre la simulation et l'état de navigation.
  const route = shallowRef<RouteOption | null>(null);
  const destination = ref<RouteDestination | null>(null);
  const position = ref<MapCoords | null>(null);
  const heading = ref<number | null>(null);
  const speedMetersPerSecond = ref<number | null>(null);
  const accuracyMeters = ref<number | null>(null);
  const gnssRawAccuracyMeters = ref<number | null>(null);
  const filteredAccuracyMeters = ref<number | null>(null);
  const gnssQuality = ref<GnssQuality>('none');
  const speedSource = ref<SpeedSource>('none');
  const speedConfidence = ref<SpeedConfidence>('none');
  const isStationary = ref(false);
  const progress = ref<NavigationState | null>(null);
  const voiceEnabled = ref(true);
  const gpsError = ref<NavigationGpsError>(null);
  const gpsPending = ref(false);
  const gpsStale = ref(false);
  const notice = ref('');
  const rerouteError = ref('');
  const rerouteCount = ref(0);
  const simulationActive = ref(false);
  const simulationTimeScale = ref(baseSimulationTimeScale);

  const isActive = computed(
    () =>
      status.value === 'navigating' ||
      status.value === 'recalculating' ||
      status.value === 'arrived',
  );

  let watchHandle: GeolocationWatchHandle | null = null;
  let voiceState: VoiceAnnouncementState = createVoiceAnnouncementState();
  let offRouteStreak = 0;
  let wrongWayStreak = 0;
  let directionDeviationStreak = 0;
  let routeDriftStreak = 0;
  let lastOnRouteProgressMeters: number | null = null;
  let reverseProgressState: ReverseProgressState = createReverseProgressState();
  let lastRerouteAt = Number.NEGATIVE_INFINITY;
  let rerouteInFlight = false;
  let runToken = 0;
  let lastAcceptedTimestamp: number | null = null;
  let staleTimer: ReturnType<typeof setTimeout> | null = null;
  let lifecycleAttached = false;
  let simulation: NavigationSimulation | null = null;
  let simulationTimer: ReturnType<typeof setInterval> | null = null;
  let lastSimulationTickAt = 0;
  const gnssFilter = createGnssPositionFilter();
  const speedEstimator = createSpeedEstimator();

  function speak(text: string) {
    if (!voiceEnabled.value || !text) return;
    voice.speak(text, { interrupt: true });
  }

  function resetPrecisionState() {
    gnssFilter.reset();
    speedEstimator.reset();
    gnssRawAccuracyMeters.value = null;
    filteredAccuracyMeters.value = null;
    gnssQuality.value = 'none';
    speedSource.value = 'none';
    speedConfidence.value = 'none';
    isStationary.value = false;
  }

  function resetDetectionTracking(seedProgressMeters: number | null = null) {
    offRouteStreak = 0;
    wrongWayStreak = 0;
    directionDeviationStreak = 0;
    routeDriftStreak = 0;
    lastOnRouteProgressMeters = null;
    reverseProgressState = createReverseProgressState(seedProgressMeters);
  }

  function stopWatch() {
    const handle = watchHandle;
    watchHandle = null;
    gpsPending.value = false;
    if (handle) {
      try {
        handle.remove();
      } catch {
        // La libération du suivi GPS ne doit jamais lever d'erreur.
      }
    }
  }

  function clearStaleTimer() {
    if (staleTimer !== null) {
      clearTimeout(staleTimer);
      staleTimer = null;
    }
  }

  function stopSimulation() {
    if (simulationTimer !== null) {
      clearInterval(simulationTimer);
      simulationTimer = null;
    }
    simulation = null;
    simulationActive.value = false;
    simulationTimeScale.value = baseSimulationTimeScale;
  }

  function emitSimulationSample() {
    const currentSimulation = simulation;
    if (!currentSimulation) return;
    const sample = currentSimulation.sample();
    handleSample({
      lat: sample.position.lat,
      lon: sample.position.lon,
      accuracy: sample.accuracyMeters,
      heading: sample.heading,
      speed: sample.speedMetersPerSecond,
      timestamp: now(),
    });
  }

  function tickSimulation() {
    const currentSimulation = simulation;
    if (!currentSimulation) return;
    if (status.value !== 'navigating' && status.value !== 'recalculating') {
      stopSimulation();
      return;
    }
    const currentTime = now();
    const deltaMs = Math.max(0, currentTime - lastSimulationTickAt);
    lastSimulationTickAt = currentTime;
    const sample = currentSimulation.advance(deltaMs);
    handleSample({
      lat: sample.position.lat,
      lon: sample.position.lon,
      accuracy: sample.accuracyMeters,
      heading: sample.heading,
      speed: sample.speedMetersPerSecond,
      timestamp: currentTime,
    });
    if (currentSimulation.done || !isActive.value) {
      stopSimulation();
    }
  }

  function resetGpsStale() {
    gpsStale.value = false;
    if (notice.value === fr.navigation.gpsStale) {
      notice.value = '';
    }
  }

  function scheduleStaleTimer() {
    clearStaleTimer();
    staleTimer = setTimeout(() => {
      staleTimer = null;
      if (status.value !== 'navigating' && status.value !== 'recalculating') return;
      if (gpsError.value !== null) return;
      gpsStale.value = true;
      gpsPending.value = false;
      notice.value = fr.navigation.gpsStale;
    }, gpsStaleTimeoutMs);
  }

  function handlePageHide() {
    storage.flush();
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      storage.flush();
    }
  }

  function attachLifecycle() {
    if (lifecycleAttached || typeof window === 'undefined') return;
    lifecycleAttached = true;
    window.addEventListener('pagehide', handlePageHide);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function detachLifecycle() {
    if (!lifecycleAttached || typeof window === 'undefined') return;
    lifecycleAttached = false;
    window.removeEventListener('pagehide', handlePageHide);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function buildSnapshot(): NavigationSnapshot | null {
    if (simulationActive.value) return null;
    if (status.value !== 'navigating' && status.value !== 'recalculating') return null;
    const currentRoute = route.value;
    const currentDestination = destination.value;
    if (!currentRoute || !currentDestination) return null;
    return {
      status: status.value,
      route: currentRoute,
      destination: currentDestination,
      context: options.getRoutingContext(),
      position: position.value ? { ...position.value } : null,
      heading: heading.value,
      speedMetersPerSecond: speedMetersPerSecond.value,
      accuracyMeters: accuracyMeters.value,
      voiceEnabled: voiceEnabled.value,
      rerouteCount: rerouteCount.value,
    };
  }

  function persist() {
    const snapshot = buildSnapshot();
    if (!snapshot) return;
    storage.save(snapshot, now());
  }

  function beginWatch() {
    stopWatch();
    gpsError.value = null;
    gpsPending.value = true;
    resetGpsStale();
    scheduleStaleTimer();
    try {
      watchHandle = options.geolocation.watchPosition(
        sample => handleSample(sample),
        error => handleGpsError(error),
        options.watchOptions ?? {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        },
      );
    } catch {
      handleGpsError('unavailable');
    }
  }

  function handleGpsError(error: 'denied' | 'unavailable') {
    if (!isActive.value || status.value === 'arrived') return;
    clearStaleTimer();
    gpsPending.value = false;
    gpsError.value = error;
    gpsStale.value = false;
    notice.value = error === 'denied' ? fr.navigation.gpsDenied : fr.navigation.gpsUnavailable;
  }

  function handleSample(sample: GeolocationSample) {
    if (status.value !== 'navigating' && status.value !== 'recalculating') return;
    if (
      !sample ||
      !isFiniteNumber(sample.lat) ||
      !isFiniteNumber(sample.lon) ||
      sample.lat < -90 ||
      sample.lat > 90 ||
      sample.lon < -180 ||
      sample.lon > 180
    ) {
      return;
    }

    const accuracy = sanitizeGpsAccuracyMeters(sample.accuracy);
    if (accuracy !== null && accuracy > MAX_GPS_ACCURACY_METERS) {
      // Relevé trop imprécis : on attend un point exploitable plutôt que de
      // faire sauter le marqueur et de déclencher un faux recalcul.
      return;
    }

    const nowMs = now();
    if (isGpsSampleStaleByAge(sample.timestamp, nowMs)) return;
    if (isGpsSampleOutOfOrder(lastAcceptedTimestamp, sample.timestamp)) return;

    const previous = position.value;
    const rawPosition: MapCoords = { lat: sample.lat, lon: sample.lon };
    const sampleTimestamp =
      isFiniteNumber(sample.timestamp) && sample.timestamp > 0 ? sample.timestamp : null;
    const elapsedMs =
      previous && lastAcceptedTimestamp !== null && sampleTimestamp !== null
        ? sampleTimestamp - lastAcceptedTimestamp
        : null;
    if (previous && !isPlausibleGpsMove(previous, rawPosition, elapsedMs)) {
      // Saut de position physiquement impossible : glitch GPS ignoré.
      return;
    }

    if (sampleTimestamp !== null) lastAcceptedTimestamp = sampleTimestamp;

    const wasGpsError = gpsError.value !== null;
    gpsPending.value = false;
    gpsError.value = null;
    resetGpsStale();
    if (
      wasGpsError &&
      (notice.value === fr.navigation.gpsDenied || notice.value === fr.navigation.gpsUnavailable)
    ) {
      notice.value = '';
    }
    scheduleStaleTimer();

    const sanitizedSpeed = sanitizeGpsSpeedMetersPerSecond(sample.speed);
    const effectiveTimestampMs = sampleTimestamp ?? nowMs;

    let nextPosition: MapCoords = rawPosition;
    let effectiveAccuracy = accuracy;
    if (simulationActive.value) {
      // Mode simulation : positions et vitesses synthétiques exactes sans latence de filtrage.
      const simSpeed =
        sanitizedSpeed !== null
          ? sanitizedSpeed
          : deriveGpsSpeedMetersPerSecond(
              previous ? haversineDistanceMeters(previous, rawPosition) : 0,
              elapsedMs,
            );
      speedMetersPerSecond.value = simSpeed;
      speedSource.value = simSpeed !== null ? 'gnss' : 'none';
      speedConfidence.value = simSpeed !== null ? 'high' : 'none';
      isStationary.value = simSpeed !== null && simSpeed < 0.1;
      gnssRawAccuracyMeters.value = accuracy;
      filteredAccuracyMeters.value = accuracy;
      gnssQuality.value = classifyGnssQuality(accuracy);
    } else {
      const filtered = gnssFilter.update({
        coords: rawPosition,
        accuracyMeters: accuracy,
        timestampMs: effectiveTimestampMs,
      });
      nextPosition = filtered.coords;
      effectiveAccuracy = accuracy !== null ? filtered.estimatedAccuracyMeters : null;
      gnssRawAccuracyMeters.value = accuracy;
      filteredAccuracyMeters.value = filtered.estimatedAccuracyMeters;
      gnssQuality.value = classifyGnssQuality(accuracy);

      const speedEstimate = speedEstimator.update({
        coords: nextPosition,
        accuracyMeters: accuracy,
        filteredAccuracyMeters: filtered.estimatedAccuracyMeters,
        dopplerSpeedMps: sanitizedSpeed,
        speedAccuracyMps: sample.speedAccuracy,
        timestampMs: effectiveTimestampMs,
      });
      speedMetersPerSecond.value = speedEstimate.speedMetersPerSecond;
      speedSource.value = speedEstimate.source;
      speedConfidence.value = speedEstimate.confidence;
      isStationary.value = speedEstimate.isStationary;
    }

    const movedDistance = previous ? haversineDistanceMeters(previous, nextPosition) : 0;
    const movementBearingDegrees =
      previous && movedDistance >= MIN_MOVEMENT_FOR_HEADING_METERS
        ? bearingDegrees(previous, nextPosition)
        : null;
    position.value = nextPosition;

    const sampleHeading = resolveNavigationHeading(
      sample.heading,
      previous,
      nextPosition,
      heading.value,
    );
    heading.value = sampleHeading;
    accuracyMeters.value = effectiveAccuracy;

    persist();
    evaluateNavigation(nextPosition, {
      movementBearingDegrees,
      movedDistanceMeters: movedDistance,
      elapsedMs,
    });
  }

  function evaluateNavigation(
    currentPosition: MapCoords,
    evaluation: {
      skipWrongWay?: boolean;
      movementBearingDegrees?: number | null;
      movedDistanceMeters?: number;
      elapsedMs?: number | null;
    } = {},
  ) {
    const currentRoute = route.value;
    if (!currentRoute) return;

    const movedDistance =
      typeof evaluation.movedDistanceMeters === 'number' &&
      Number.isFinite(evaluation.movedDistanceMeters)
        ? Math.max(0, evaluation.movedDistanceMeters)
        : 0;
    const elapsedSeconds =
      typeof evaluation.elapsedMs === 'number' &&
      Number.isFinite(evaluation.elapsedMs) &&
      evaluation.elapsedMs > 0
        ? Math.min(evaluation.elapsedMs / 1000, 120)
        : 0;
    const speed = speedMetersPerSecond.value;
    const estimatedTravel =
      typeof speed === 'number' && Number.isFinite(speed) ? speed * elapsedSeconds : 0;
    const forwardTolerance = Math.max(
      progressForwardTolerance,
      Math.max(movedDistance * 1.5, estimatedTravel * 1.5) + 75,
    );
    const nextProgress = computeNavigationState(currentRoute, currentPosition, {
      arrivalThresholdMeters: arrivalThreshold,
      offRouteThresholdMeters: offRouteThreshold,
      previousProgressMeters: lastOnRouteProgressMeters,
      progressBackwardToleranceMeters: progressBackwardTolerance,
      progressForwardToleranceMeters: forwardTolerance,
    });
    progress.value = nextProgress;

    const { announcement, state } = selectVoiceAnnouncement(nextProgress, voiceState);
    voiceState = state;
    if (announcement) {
      speak(announcement.text);
    }

    if (nextProgress.arrived) {
      if (status.value !== 'arrived') {
        runToken += 1;
        rerouteInFlight = false;
        status.value = 'arrived';
        resetDetectionTracking();
        notice.value = '';
        rerouteError.value = '';
        stopWatch();
        stopSimulation();
        clearStaleTimer();
        resetGpsStale();
        if (route.value) {
          // Arrivée : la navigation est terminée, on libère l'index WASM.
          disposePreparedNavigationRoute(route.value);
        }
        wakeLock.release();
        storage.clear();
        detachLifecycle();
      }
      return;
    }

    if (status.value !== 'navigating') {
      return;
    }

    if (nextProgress.offRoute) {
      offRouteStreak += 1;
    } else {
      offRouteStreak = 0;
    }

    const simulationNeutral = simulationActive.value;
    const prepared = prepareNavigationRoute(currentRoute);
    const nearbyRouteBearings =
      nextProgress.offRoute || nextProgress.segmentIndex < 0 || simulationNeutral
        ? []
        : resolveRouteBearingCandidatesNearProgress(
            prepared.geometry,
            prepared.cumulative,
            nextProgress.segmentIndex,
            nextProgress.progressMeters,
          );

    // Comparaison du cap utilisateur avec la direction courante de l'itinéraire :
    // un demi-tour ou un contre-sens sur le même tracé ne sort pas du corridor
    // (distance ~0) mais déclenche un recalcul après confirmation. Les segments
    // adjacents proches du sommet sont tolérés pour les virages et épingles.
    const wrongWay =
      !evaluation.skipWrongWay &&
      !simulationNeutral &&
      !nextProgress.offRoute &&
      nextProgress.routeBearingDegrees !== null &&
      isWrongWayHeadingOnRoute(
        nextProgress.routeBearingDegrees,
        nearbyRouteBearings,
        heading.value,
        speedMetersPerSecond.value,
        {
          angleThresholdDegrees: options.wrongWayAngleDegrees,
          minSpeedMetersPerSecond: options.wrongWayMinSpeedMetersPerSecond,
        },
      );
    if (wrongWay) {
      wrongWayStreak += 1;
    } else {
      wrongWayStreak = 0;
    }

    // Écart intermédiaire (rue transversale, sortie de l'axe sans atteindre le
    // demi-tour) : le cap doit différer de tous les segments proches et le
    // déplacement réel doit confirmer cet écart quand il est exploitable.
    let deviating = false;
    if (
      !evaluation.skipWrongWay &&
      !simulationNeutral &&
      !wrongWay &&
      !nextProgress.offRoute &&
      nearbyRouteBearings.length > 0
    ) {
      const deviationOptions = {
        angleThresholdDegrees: directionDeviationAngleDegrees,
        minSpeedMetersPerSecond: directionDeviationMinSpeed,
      };
      deviating = isDirectionDeviatingFromRoute(
        nearbyRouteBearings,
        heading.value,
        speedMetersPerSecond.value,
        deviationOptions,
      );
      if (deviating) {
        const movementBearing = evaluation.movementBearingDegrees;
        if (typeof movementBearing === 'number' && Number.isFinite(movementBearing)) {
          deviating = isDirectionDeviatingFromRoute(
            nearbyRouteBearings,
            movementBearing,
            speedMetersPerSecond.value,
            deviationOptions,
          );
        }
      }
    }
    directionDeviationStreak = deviating ? directionDeviationStreak + 1 : 0;

    // Rue parallèle ou voie de service dans le corridor : dérive latérale
    // soutenue avant même de dépasser le seuil hors itinéraire.
    const drifting =
      !simulationNeutral &&
      !nextProgress.offRoute &&
      isRouteDrifting(nextProgress.distanceFromRouteMeters, speedMetersPerSecond.value, {
        thresholdMeters: routeDriftThreshold,
        offRouteThresholdMeters: offRouteThreshold,
        minSpeedMetersPerSecond: routeDriftMinSpeed,
      });
    routeDriftStreak = drifting ? routeDriftStreak + 1 : 0;

    // Recul lent : progression durablement décroissante à vitesse inférieure
    // au seuil exploitable (ou cap absent). Couvre une marche arrière lente ou
    // un GPS sans cap dont le déplacement est inférieur au seuil de dérivation.
    let reverseConfirmed = false;
    if (evaluation.skipWrongWay) {
      reverseProgressState = createReverseProgressState(nextProgress.progressMeters);
    } else if (nextProgress.offRoute || simulationNeutral) {
      reverseProgressState = createReverseProgressState();
    } else {
      const reverseMaxSpeed =
        heading.value === null ? Number.POSITIVE_INFINITY : reverseProgressMaxSpeed;
      const reverse = updateReverseProgress(
        reverseProgressState,
        {
          progressMeters: nextProgress.progressMeters,
          speedMetersPerSecond: speedMetersPerSecond.value,
        },
        {
          maxSpeedMetersPerSecond: reverseMaxSpeed,
          minRegressionMeters: reverseProgressMinRegression,
          confirmations: reverseProgressConfirmations,
        },
      );
      reverseProgressState = reverse.state;
      reverseConfirmed = reverse.confirmed;
    }

    // En cas de rupture de continuité (position proche d'une autre branche du
    // tracé), on conserve la progression bornée comme référence : les relevés
    // suivants sur la mauvaise branche restent hors corridor tant que
    // l'utilisateur ne revient pas sur la branche attendue ou n'est pas recalculé.
    lastOnRouteProgressMeters =
      nextProgress.offRoute && !nextProgress.progressContinuityViolation
        ? null
        : nextProgress.progressMeters;

    if (
      offRouteStreak >= offRouteConfirmations ||
      wrongWayStreak >= wrongWayConfirmations ||
      directionDeviationStreak >= directionDeviationConfirmations ||
      routeDriftStreak >= routeDriftConfirmations ||
      reverseConfirmed
    ) {
      void triggerReroute();
    }
  }

  async function triggerReroute() {
    if (simulationActive.value) return;
    if (status.value !== 'navigating' || rerouteInFlight) return;
    const currentPosition = position.value;
    const currentDestination = destination.value;
    if (!currentPosition || !currentDestination) return;

    const currentTime = now();
    if (currentTime - lastRerouteAt < rerouteCooldownMs) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      lastRerouteAt = currentTime;
      rerouteError.value = fr.navigation.rerouteOffline;
      persist();
      return;
    }

    lastRerouteAt = currentTime;
    rerouteInFlight = true;
    status.value = 'recalculating';
    notice.value = fr.navigation.rerouting;
    rerouteError.value = '';
    persist();
    const token = runToken;
    const context = options.getRoutingContext();

    try {
      const routes = await options.routingClient.calculateRoute({
        from: { lat: currentPosition.lat, lon: currentPosition.lon },
        to: currentDestination.coords,
        profile: context.profile,
        alternatives: 0,
        avoid: context.avoid,
        traffic: isRouteTrafficApplicable(context.profile) ? context.traffic : false,
      });

      if (token !== runToken) return;
      if (!routes || routes.length === 0) {
        throw new RoutingApiError(fr.navigation.rerouteFailed, 'no-route', 422);
      }

      const nextRoute = routes[0];
      if (route.value && route.value !== nextRoute) {
        disposePreparedNavigationRoute(route.value);
      }
      route.value = nextRoute;
      rerouteCount.value += 1;
      rerouteInFlight = false;
      status.value = 'navigating';
      resetDetectionTracking();
      rerouteError.value = '';
      notice.value = fr.navigation.rerouted;
      voiceState = createVoiceAnnouncementState(true);
      persist();
      speak(`${fr.navigation.voice.rerouted} ${buildStartInstruction(nextRoute)}`);
      if (position.value) {
        // Le cap courant peut être hérité de l'ancien itinéraire : on laisse le
        // prochain relevé GPS confirmer un éventuel contre-sens sur le nouveau.
        evaluateNavigation(position.value, { skipWrongWay: true });
      }
    } catch (error) {
      if (token !== runToken) return;
      rerouteInFlight = false;
      if (status.value === 'recalculating') {
        status.value = 'navigating';
      }
      notice.value = '';
      rerouteError.value =
        error instanceof RoutingApiError ? error.message : fr.navigation.rerouteFailed;
      persist();
    }
  }

  function resetSessionState(payload: NavigationStartPayload) {
    stopWatch();
    clearStaleTimer();
    runToken += 1;
    if (route.value && route.value !== payload.route) {
      disposePreparedNavigationRoute(route.value);
    }
    route.value = payload.route;
    destination.value = payload.destination;
    position.value = null;
    heading.value = null;
    speedMetersPerSecond.value = null;
    accuracyMeters.value = null;
    resetPrecisionState();
    progress.value = null;
    gpsError.value = null;
    resetGpsStale();
    notice.value = '';
    rerouteError.value = '';
    rerouteCount.value = 0;
    resetDetectionTracking();
    lastRerouteAt = Number.NEGATIVE_INFINITY;
    rerouteInFlight = false;
    lastAcceptedTimestamp = null;
    status.value = 'navigating';
    voiceState = createVoiceAnnouncementState(true);
    storage.clear();
    attachLifecycle();
  }

  function start(payload: NavigationStartPayload) {
    stopSimulation();
    resetSessionState(payload);
    persist();
    wakeLock.acquire();
    speak(buildStartInstruction(payload.route));
    beginWatch();
  }

  function startSimulation(payload: NavigationStartPayload): boolean {
    const created = createNavigationSimulation(payload.route, {
      timeScale: baseSimulationTimeScale,
    });
    if (!created) return false;
    stopSimulation();
    resetSessionState(payload);
    simulationActive.value = true;
    simulation = created;
    simulationTimeScale.value = created.timeScale;
    wakeLock.acquire();
    speak(buildStartInstruction(payload.route));
    lastSimulationTickAt = now();
    emitSimulationSample();
    if (status.value === 'navigating' && !created.done && simulation === created) {
      const tickMs = Math.max(20, options.simulationTickMs ?? SIMULATION_TICK_INTERVAL_MS);
      simulationTimer = setInterval(tickSimulation, tickMs);
    }
    return true;
  }

  function setSimulationTimeScale(scale: number): number {
    if (simulation) {
      simulationTimeScale.value = simulation.setTimeScale(scale);
      if (simulationActive.value) {
        // Le prochain tick ne doit pas appliquer le nouveau facteur au temps
        // écoulé depuis le tick précédent.
        lastSimulationTickAt = now();
      }
    } else {
      simulationTimeScale.value = normalizeSimulationTimeScale(scale, baseSimulationTimeScale);
    }
    return simulationTimeScale.value;
  }

  function restore(): RestoredNavigation | null {
    if (status.value !== 'idle') return null;
    const snapshot = storage.load(now());
    if (!snapshot) return null;
    stopSimulation();
    stopWatch();
    clearStaleTimer();
    runToken += 1;
    if (route.value && route.value !== snapshot.route) {
      disposePreparedNavigationRoute(route.value);
    }
    route.value = snapshot.route;
    destination.value = snapshot.destination;
    position.value = snapshot.position ? { ...snapshot.position } : null;
    heading.value = snapshot.heading;
    speedMetersPerSecond.value = snapshot.speedMetersPerSecond;
    accuracyMeters.value = snapshot.accuracyMeters;
    resetPrecisionState();
    gnssRawAccuracyMeters.value = snapshot.accuracyMeters;
    filteredAccuracyMeters.value = snapshot.accuracyMeters;
    gnssQuality.value = classifyGnssQuality(snapshot.accuracyMeters);
    voiceEnabled.value = snapshot.voiceEnabled;
    rerouteCount.value = snapshot.rerouteCount;
    gpsError.value = null;
    resetGpsStale();
    notice.value = '';
    rerouteError.value = '';
    resetDetectionTracking();
    lastRerouteAt = Number.NEGATIVE_INFINITY;
    rerouteInFlight = false;
    lastAcceptedTimestamp = null;
    status.value = 'navigating';
    voiceState = createVoiceAnnouncementState(true);
    progress.value = position.value
      ? computeNavigationState(snapshot.route, position.value, {
          arrivalThresholdMeters: arrivalThreshold,
          offRouteThresholdMeters: offRouteThreshold,
        })
      : null;
    if (progress.value && !progress.value.offRoute) {
      lastOnRouteProgressMeters = progress.value.progressMeters;
      reverseProgressState = createReverseProgressState(progress.value.progressMeters);
    }
    attachLifecycle();
    wakeLock.acquire();
    beginWatch();
    return { context: snapshot.context };
  }

  function resetRuntimeState() {
    stopSimulation();
    status.value = 'idle';
    if (route.value) {
      // Libère l'index WASM de l'itinéraire actif (arrêt ou fin de session).
      disposePreparedNavigationRoute(route.value);
    }
    route.value = null;
    destination.value = null;
    position.value = null;
    heading.value = null;
    speedMetersPerSecond.value = null;
    accuracyMeters.value = null;
    resetPrecisionState();
    progress.value = null;
    gpsError.value = null;
    gpsPending.value = false;
    gpsStale.value = false;
    notice.value = '';
    rerouteError.value = '';
    rerouteCount.value = 0;
    resetDetectionTracking();
    lastRerouteAt = Number.NEGATIVE_INFINITY;
    rerouteInFlight = false;
    lastAcceptedTimestamp = null;
    voiceState = createVoiceAnnouncementState();
  }

  function stop() {
    runToken += 1;
    stopWatch();
    clearStaleTimer();
    wakeLock.release();
    voice.cancel();
    storage.clear();
    detachLifecycle();
    resetRuntimeState();
  }

  function dispose() {
    runToken += 1;
    stopWatch();
    clearStaleTimer();
    wakeLock.release();
    voice.cancel();
    detachLifecycle();
    // Un démontage (changement d'onglet, fermeture de vue) ne doit pas effacer
    // la navigation en cours : on force seulement l'écriture du dernier état.
    storage.flush();
    storage.dispose();
    resetRuntimeState();
  }

  function retryGps() {
    if (simulationActive.value) return;
    if (status.value !== 'navigating' && status.value !== 'recalculating') return;
    beginWatch();
  }

  function setVoiceEnabled(enabled: boolean) {
    voiceEnabled.value = enabled;
    if (!enabled) {
      voice.cancel();
    }
    persist();
  }

  function toggleVoice() {
    setVoiceEnabled(!voiceEnabled.value);
  }

  return {
    status: readonly(status),
    route: readonly(route),
    destination: readonly(destination),
    position: readonly(position),
    heading: readonly(heading),
    speedMetersPerSecond: readonly(speedMetersPerSecond),
    accuracyMeters: readonly(accuracyMeters),
    gnssRawAccuracyMeters: readonly(gnssRawAccuracyMeters),
    filteredAccuracyMeters: readonly(filteredAccuracyMeters),
    gnssQuality: readonly(gnssQuality),
    speedSource: readonly(speedSource),
    speedConfidence: readonly(speedConfidence),
    isStationary: readonly(isStationary),
    progress: readonly(progress),
    voiceEnabled: readonly(voiceEnabled),
    gpsError: readonly(gpsError),
    gpsPending: readonly(gpsPending),
    gpsStale: readonly(gpsStale),
    notice: readonly(notice),
    rerouteError: readonly(rerouteError),
    rerouteCount: readonly(rerouteCount),
    simulationActive: readonly(simulationActive),
    simulationTimeScale: readonly(simulationTimeScale),
    isActive,
    start,
    startSimulation,
    setSimulationTimeScale,
    restore,
    stop,
    retryGps,
    setVoiceEnabled,
    toggleVoice,
    dispose,
  };
}
