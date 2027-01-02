import { afterEach, describe, expect, it, vi } from 'vitest';
import { fr } from '@/i18n/fr';
import {
  JsGeoEngine,
  setGeoEngine,
  type GeoEngine,
  type RouteIndexHandle,
} from '@/services/geo/geoEngine';
import type { GeolocationAdapter } from '@/services/geolocation';
import {
  createNavigationStorage,
  NAVIGATION_STORAGE_KEY,
  type NavigationStorage,
} from '@/services/navigationStorage';
import { RoutingApiError, type RoutingClient } from '@/services/routing';
import type { ScreenWakeLock } from '@/services/screenWakeLock';
import type { VoiceGuidance } from '@/services/voiceGuidance';
import type {
  GeolocationSample,
  GeolocationWatchCallback,
  GeolocationWatchError,
  GeolocationWatchErrorCallback,
  GeolocationWatchOptions,
  MapCoords,
} from '@/types/geo';
import type { RouteDestination, RouteOption, RouteStep } from '@/types/routing';
import { haversineDistanceMeters } from '@/utils/navigation';
import { useNavigation, type NavigationRoutingContext } from './useNavigation';

const A: MapCoords = { lat: 45.76, lon: 4.83 };
const B: MapCoords = { lat: 45.765, lon: 4.83 };
const C: MapCoords = { lat: 45.765, lon: 4.84 };

const step0: RouteStep = {
  index: 0,
  instruction: 'Conduisez vers le nord',
  verbalInstruction: 'Conduisez vers le nord',
  distanceMeters: 556,
  durationSeconds: 60,
  geometryIndex: 0,
  endGeometryIndex: 1,
  streetNames: [],
  maneuverType: 1,
  roundaboutExitCount: null,
  lanes: [],
  speedLimitKmh: null,
};

const step1: RouteStep = {
  index: 1,
  instruction: 'Tournez à droite dans Rue X',
  verbalInstruction: 'Tournez à droite dans Rue X',
  distanceMeters: 782,
  durationSeconds: 90,
  geometryIndex: 1,
  endGeometryIndex: 2,
  streetNames: ['Rue X'],
  maneuverType: 10,
  roundaboutExitCount: null,
  lanes: [{ directions: ['right'], valid: true, active: true }],
  speedLimitKmh: null,
};

const route: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 1338,
  durationSeconds: 150,
  geometry: [A, B, C],
  steps: [step0, step1],
};

const reroutedRoute: RouteOption = {
  ...route,
  id: 'reroute-1',
  geometry: [{ lat: 45.762, lon: 4.845 }, { lat: 45.764, lon: 4.838 }, C],
  steps: [
    { ...step0, instruction: 'Rejoignez la rue principale', verbalInstruction: 'Rejoignez la rue principale' },
    step1,
  ],
};

const destination: RouteDestination = {
  id: 'photon:N:1',
  label: 'Place Bellecour',
  subtitle: '69002 Lyon, France',
  coords: C,
};

interface SetupOptions {
  context?: Partial<NavigationRoutingContext>;
  cooldownMs?: number;
  storage?: NavigationStorage;
  gpsStaleTimeoutMs?: number;
  startTime?: number;
  simulationTimeScale?: number;
  simulationTickMs?: number;
  route?: RouteOption;
  destination?: RouteDestination;
  watchOptions?: GeolocationWatchOptions;
  offRouteConfirmations?: number;
  offRouteThresholdMeters?: number;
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
}

function setup(options: SetupOptions = {}) {
  let onSample: GeolocationWatchCallback | null = null;
  let onError: GeolocationWatchErrorCallback | undefined;
  const remove = vi.fn();
  const watchPosition = vi.fn<GeolocationAdapter['watchPosition']>((sample, error) => {
    onSample = sample;
    onError = error;
    return { remove };
  });
  const getCurrentPosition = vi.fn<GeolocationAdapter['getCurrentPosition']>();
  const geolocation: GeolocationAdapter = { getCurrentPosition, watchPosition };
  const calculateRoute = vi.fn<RoutingClient['calculateRoute']>();
  const routingClient: RoutingClient = { calculateRoute };
  const voice = {
    supported: true,
    speak: vi.fn(),
    cancel: vi.fn(),
  } satisfies VoiceGuidance;
  const wakeLock = {
    supported: true,
    acquire: vi.fn(),
    release: vi.fn(),
    dispose: vi.fn(),
  } satisfies ScreenWakeLock;
  let currentTime = options.startTime ?? 100_000;
  const context: NavigationRoutingContext = {
    profile: 'car',
    avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
    traffic: true,
    ...options.context,
  };
  const navigation = useNavigation({
    geolocation,
    routingClient,
    voice,
    wakeLock,
    storage: options.storage,
    getRoutingContext: () => context,
    now: () => currentTime,
    rerouteCooldownMs: options.cooldownMs ?? 4000,
    gpsStaleTimeoutMs: options.gpsStaleTimeoutMs,
    simulationTimeScale: options.simulationTimeScale,
    simulationTickMs: options.simulationTickMs,
    offRouteConfirmations: options.offRouteConfirmations,
    offRouteThresholdMeters: options.offRouteThresholdMeters,
    wrongWayConfirmations: options.wrongWayConfirmations,
    wrongWayAngleDegrees: options.wrongWayAngleDegrees,
    wrongWayMinSpeedMetersPerSecond: options.wrongWayMinSpeedMetersPerSecond,
    directionDeviationConfirmations: options.directionDeviationConfirmations,
    directionDeviationAngleDegrees: options.directionDeviationAngleDegrees,
    directionDeviationMinSpeedMetersPerSecond: options.directionDeviationMinSpeedMetersPerSecond,
    routeDriftConfirmations: options.routeDriftConfirmations,
    routeDriftThresholdMeters: options.routeDriftThresholdMeters,
    routeDriftMinSpeedMetersPerSecond: options.routeDriftMinSpeedMetersPerSecond,
    reverseProgressConfirmations: options.reverseProgressConfirmations,
    reverseProgressMaxSpeedMetersPerSecond: options.reverseProgressMaxSpeedMetersPerSecond,
    reverseProgressMinRegressionMeters: options.reverseProgressMinRegressionMeters,
    progressBackwardToleranceMeters: options.progressBackwardToleranceMeters,
    progressForwardToleranceMeters: options.progressForwardToleranceMeters,
    watchOptions: options.watchOptions,
  });

  function emitSample(overrides: Partial<GeolocationSample> = {}) {
    onSample?.({
      lat: A.lat,
      lon: A.lon,
      accuracy: 5,
      heading: null,
      speed: null,
      timestamp: currentTime,
      ...overrides,
    });
  }

  function emitError(error: GeolocationWatchError) {
    onError?.(error);
  }

  function pointOnAB(fraction: number): MapCoords {
    return {
      lat: A.lat + (B.lat - A.lat) * fraction,
      lon: A.lon,
    };
  }

  return {
    navigation,
    watchPosition,
    remove,
    calculateRoute,
    voice,
    wakeLock,
    context,
    emitSample,
    emitError,
    pointOnAB,
    advanceTime: (ms: number) => {
      currentTime += ms;
    },
    start: () =>
      navigation.start({
        route: options.route ?? route,
        destination: options.destination ?? destination,
      }),
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function createTestStorage(throttleMs = 0) {
  const raw = new MemoryStorage();
  return {
    raw,
    navigationStorage: createNavigationStorage({ storage: raw, throttleMs }),
  };
}

describe('useNavigation', () => {
  const originalOnLine = navigator.onLine;

  afterEach(() => {
    vi.useRealTimers();
    setGeoEngine(null);
    window.localStorage.clear();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: originalOnLine,
    });
  });

  it('démarre la navigation : suivi GPS, annonce de départ et progression de la position', () => {
    const { navigation, watchPosition, voice, emitSample, start } = setup();

    expect(navigation.isActive.value).toBe(false);
    start();

    expect(navigation.status.value).toBe('navigating');
    expect(navigation.isActive.value).toBe(true);
    expect(navigation.route.value).toEqual(route);
    expect(navigation.destination.value).toEqual(destination);
    expect(navigation.gpsPending.value).toBe(true);
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(watchPosition.mock.calls[0][2]).toEqual({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });
    expect(voice.speak).toHaveBeenCalledWith(step0.verbalInstruction, { interrupt: true });

    emitSample({
      lat: A.lat + 0.001,
      lon: A.lon,
      heading: 35,
      speed: 12.5,
      accuracy: 8,
    });

    expect(navigation.gpsPending.value).toBe(false);
    expect(navigation.position.value).toEqual({ lat: A.lat + 0.001, lon: A.lon });
    expect(navigation.heading.value).toBe(35);
    expect(navigation.speedMetersPerSecond.value).toBe(12.5);
    expect(navigation.accuracyMeters.value).toBe(8);
    expect(navigation.progress.value?.progressMeters).toBeGreaterThan(100);
    expect(navigation.progress.value?.remainingMeters).toBeLessThan(1300);
  });

  it('calcule le cap à partir du déplacement quand le GPS ne le fournit pas', () => {
    const { navigation, emitSample, start } = setup();
    start();
    emitSample({ lat: A.lat, lon: A.lon, heading: null, speed: -1 });
    expect(navigation.heading.value).toBeNull();
    expect(navigation.speedMetersPerSecond.value).toBeNull();

    emitSample({ lat: A.lat + 0.0002, lon: A.lon, heading: -1, speed: -3 });
    expect(navigation.heading.value).toBeCloseTo(0, 1);
    expect(navigation.speedMetersPerSecond.value).toBeNull();

    emitSample({ lat: A.lat + 0.0002, lon: A.lon + 0.0002, heading: null });
    expect(navigation.heading.value).toBeGreaterThan(80);
    expect(navigation.heading.value).toBeLessThan(100);
  });

  it('annonce les seuils 500/200/50 m sans répétition et coupe la voix à la demande', () => {
    const { navigation, voice, emitSample, pointOnAB, start } = setup();
    start();
    expect(voice.speak).toHaveBeenCalledTimes(1);

    emitSample(pointOnAB(0.5));
    expect(voice.speak).toHaveBeenCalledTimes(2);
    expect(voice.speak.mock.calls[1][0]).toMatch(/^Dans 300 mètres, tournez à droite dans Rue X$/);
    expect(voice.speak.mock.calls[1][1]).toEqual({ interrupt: true });

    emitSample(pointOnAB(0.52));
    expect(voice.speak).toHaveBeenCalledTimes(2);

    emitSample(pointOnAB(0.75));
    expect(voice.speak).toHaveBeenCalledTimes(3);
    expect(voice.speak.mock.calls[2][0]).toMatch(/^Dans 150 mètres, tournez à droite dans Rue X$/);

    navigation.toggleVoice();
    expect(navigation.voiceEnabled.value).toBe(false);
    expect(voice.cancel).toHaveBeenCalledTimes(1);

    emitSample(pointOnAB(0.95));
    expect(voice.speak).toHaveBeenCalledTimes(3);

    navigation.setVoiceEnabled(true);
    expect(navigation.voiceEnabled.value).toBe(true);
    emitSample({ lat: C.lat, lon: C.lon });
    expect(voice.speak).toHaveBeenCalledTimes(4);
    expect(voice.speak.mock.calls[3][0]).toBe(fr.navigation.voice.arrival);
  });

  it('recalcule après deux relevés hors itinéraire confirmés, avec les paramètres courants', async () => {
    const { navigation, calculateRoute, emitSample, advanceTime, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();

    emitSample({ ...far });
    expect(navigation.status.value).toBe('navigating');
    expect(calculateRoute).not.toHaveBeenCalled();

    emitSample({ ...pointOnRoute(), lat: 45.762, lon: 4.83 });
    expect(calculateRoute).not.toHaveBeenCalled();

    emitSample({ ...far });
    emitSample({ ...far, lat: far.lat + 0.0001 });
    advanceTime(100);
    // second relevé consécutif hors itinéraire
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(navigation.status.value).toBe('recalculating');
    expect(navigation.notice.value).toBe(fr.navigation.rerouting);
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      from: { lat: expect.closeTo(far.lat + 0.0001, 3), lon: far.lon },
      to: destination.coords,
      profile: 'car',
      alternatives: 0,
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
      traffic: true,
    });

    await flushPromises();

    expect(navigation.status.value).toBe('navigating');
    expect(navigation.route.value).toEqual(reroutedRoute);
    expect(navigation.rerouteCount.value).toBe(1);
    expect(navigation.rerouteError.value).toBe('');
    expect(navigation.notice.value).toBe(fr.navigation.rerouted);
    expect(calculateRoute).toHaveBeenCalledTimes(1);
  });

  function pointOnRoute(): MapCoords {
    return { lat: A.lat + 0.001, lon: A.lon };
  }

  it('recalcule en temps réel après un demi-tour confirmé sur le même itinéraire', async () => {
    const { navigation, calculateRoute, emitSample, pointOnAB, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    // Cap aligné sur le segment nord : aucun recalcul.
    emitSample({ ...pointOnAB(0.45), heading: 0, speed: 10 });
    expect(navigation.progress.value?.offRoute).toBe(false);
    expect(calculateRoute).not.toHaveBeenCalled();

    // Demi-tour : premier relevé à contre-sens, confirmation encore insuffisante.
    emitSample({ ...pointOnAB(0.4), heading: 180, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Deuxième relevé consécutif à contre-sens, toujours sur le tracé : recalcul.
    const uturnPosition = pointOnAB(0.35);
    emitSample({ ...uturnPosition, heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(navigation.status.value).toBe('recalculating');
    expect(navigation.notice.value).toBe(fr.navigation.rerouting);
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      from: uturnPosition,
      to: destination.coords,
      profile: 'car',
      alternatives: 0,
      traffic: true,
    });

    await flushPromises();

    expect(navigation.status.value).toBe('navigating');
    expect(navigation.route.value).toEqual(reroutedRoute);
    expect(navigation.rerouteCount.value).toBe(1);
    expect(navigation.notice.value).toBe(fr.navigation.rerouted);
    expect(navigation.rerouteError.value).toBe('');
    // Le cap hérité de l'ancien itinéraire ne relance pas de recalcul immédiat.
    expect(calculateRoute).toHaveBeenCalledTimes(1);
  });

  it('persiste la détection de contresens après un recalcul si le cap opposé demeure', async () => {
    const { navigation, calculateRoute, emitSample, pointOnAB, start } = setup({ cooldownMs: 0 });
    const reroutedFromPosition: RouteOption = {
      ...route,
      id: 'reroute-north',
      geometry: [pointOnAB(0.35), B, C],
      steps: [step0, step1],
    };
    calculateRoute.mockResolvedValue([reroutedFromPosition]);
    start();

    emitSample({ ...pointOnAB(0.4), heading: 0, speed: 10 });
    emitSample({ ...pointOnAB(0.38), heading: 180, speed: 10 });
    emitSample({ ...pointOnAB(0.35), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(navigation.route.value).toEqual(reroutedFromPosition);
    // Le cap hérité de l'ancien itinéraire ne relance pas immédiatement.
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    // Le cap reste opposé au nouveau tracé : deux nouveaux relevés confirment
    // un second recalcul, sans rester bloqué sur l'ancien itinéraire.
    emitSample({ ...pointOnAB(0.33), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    emitSample({ ...pointOnAB(0.31), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    await flushPromises();
    expect(navigation.rerouteCount.value).toBe(2);
  });

  it('détecte une déviation sans cap GPS fourni grâce au déplacement réel', async () => {
    const { calculateRoute, emitSample, pointOnAB, start } = setup({
      routeDriftConfirmations: 10,
    });
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    const base = pointOnAB(0.4);
    emitSample({ ...base, heading: null, speed: 10 });
    // Quatre relevés cap absent, déplacement latéral d'environ 5 m vers l'est
    // (derive latérale sous le seuil de 25 m : seule la direction est en cause).
    for (let index = 1; index <= 3; index += 1) {
      emitSample({
        lat: base.lat,
        lon: base.lon + index * 0.000064,
        heading: null,
        speed: 10,
      });
    }
    expect(calculateRoute).not.toHaveBeenCalled();
    emitSample({
      lat: base.lat,
      lon: base.lon + 4 * 0.000064,
      heading: null,
      speed: 10,
    });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();
  });

  it('ignore un cap opposé à l’arrêt ou à faible allure et réinitialise la confirmation', async () => {
    const { calculateRoute, emitSample, pointOnAB, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    // À l'arrêt ou trop lent : le cap GPS n'est pas exploitable.
    emitSample({ ...pointOnAB(0.4), heading: 180, speed: 0 });
    emitSample({ ...pointOnAB(0.39), heading: 180, speed: 1 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Un relevé à contre-sens puis un cap réaligné réinitialise la confirmation.
    emitSample({ ...pointOnAB(0.38), heading: 180, speed: 10 });
    emitSample({ ...pointOnAB(0.37), heading: 0, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Un simple écart de 90° (virage) ne déclenche pas de recalcul.
    emitSample({ ...pointOnAB(0.36), heading: 90, speed: 10 });
    emitSample({ ...pointOnAB(0.35), heading: 90, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Deux relevés consécutifs à contre-sens déclenchent le recalcul.
    emitSample({ ...pointOnAB(0.34), heading: 180, speed: 10 });
    emitSample({ ...pointOnAB(0.33), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
  });

  it('respecte l’échec et la temporisation du recalcul sur contresens', async () => {
    const { navigation, calculateRoute, emitSample, advanceTime, pointOnAB, start } = setup();
    calculateRoute.mockRejectedValue(
      new RoutingApiError(fr.routing.errorTimeout, 'timeout', 504),
    );
    start();

    emitSample({ ...pointOnAB(0.5), heading: 180, speed: 10 });
    emitSample({ ...pointOnAB(0.45), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();

    expect(navigation.status.value).toBe('navigating');
    expect(navigation.route.value).toEqual(route);
    expect(navigation.rerouteError.value).toBe(fr.routing.errorTimeout);
    expect(navigation.rerouteCount.value).toBe(0);

    // Pendant la temporisation, aucun nouvel appel malgré un cap toujours opposé.
    emitSample({ ...pointOnAB(0.4), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    advanceTime(4000);
    emitSample({ ...pointOnAB(0.35), heading: 180, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    await flushPromises();
  });

  it('recalcule après une déviation de direction intermédiaire soutenue puis la réinitialise', async () => {
    const { navigation, calculateRoute, emitSample, pointOnAB, start } = setup({
      routeDriftConfirmations: 10,
    });
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    const eastOfRoute = (fraction: number, lonOffset: number): MapCoords => ({
      lat: A.lat + (B.lat - A.lat) * fraction,
      lon: A.lon + lonOffset,
    });

    emitSample({ ...pointOnAB(0.3), heading: 0, speed: 10 });
    // Deux relevés à 90° (déviation intermédiaire) sans confirmation suffisante.
    emitSample({ ...eastOfRoute(0.3, 0.0001), heading: 90, speed: 10 });
    emitSample({ ...eastOfRoute(0.3, 0.0002), heading: 90, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Retour sur l'itinéraire avec un cap aligné : la confirmation repart de zéro.
    emitSample({ ...pointOnAB(0.31), heading: 0, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    const positions = [1, 2, 3, 4].map(index => eastOfRoute(0.31, index * 0.0001));
    for (const position of positions.slice(0, 3)) {
      emitSample({ ...position, heading: 90, speed: 10 });
    }
    expect(calculateRoute).not.toHaveBeenCalled();
    // Quatrième écart consécutif confirmé (déplacement réel également hors axe).
    const lastDeviation = positions[3];
    emitSample({ ...lastDeviation, heading: 90, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(navigation.status.value).toBe('recalculating');
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      from: lastDeviation,
      to: destination.coords,
    });
    await flushPromises();
  });

  it('tolère un cap aligné sur le segment suivant à l’approche d’un virage', async () => {
    const { calculateRoute, emitSample, start } = setup();
    start();

    const beforeCorner = { lat: B.lat - 60 / 111_320, lon: B.lon };
    emitSample({ ...beforeCorner, heading: 0, speed: 10 });
    // À 60 m du sommet, le segment suivant (est) fait partie des directions
    // tolérées : un cap à 90° ne doit pas déclencher de recalcul.
    for (let index = 1; index <= 4; index += 1) {
      emitSample({
        lat: beforeCorner.lat,
        lon: beforeCorner.lon + index * 0.00005,
        heading: 90,
        speed: 10,
      });
    }
    expect(calculateRoute).not.toHaveBeenCalled();
  });

  it('recalcule après une dérive latérale soutenue dans le corridor et la réinitialise', async () => {
    const { navigation, calculateRoute, emitSample, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    const lateralLon = 0.00039;
    // Deux relevés décalés d'environ 30 m (dans le corridor de 45 m).
    emitSample({ lat: A.lat, lon: A.lon + lateralLon, heading: 0, speed: 10 });
    emitSample({ lat: A.lat + 0.0002, lon: A.lon + lateralLon, heading: 0, speed: 10 });
    expect(navigation.progress.value?.offRoute).toBe(false);
    expect(calculateRoute).not.toHaveBeenCalled();

    // Retour dans l'axe : remise à zéro de la confirmation.
    emitSample({ lat: A.lat + 0.0004, lon: A.lon, heading: 0, speed: 10 });
    emitSample({ lat: A.lat + 0.0006, lon: A.lon + lateralLon, heading: 0, speed: 10 });
    emitSample({ lat: A.lat + 0.0008, lon: A.lon + lateralLon, heading: 0, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();

    const third = { lat: A.lat + 0.001, lon: A.lon + lateralLon };
    emitSample({ ...third, heading: 0, speed: 10 });
    expect(calculateRoute).not.toHaveBeenCalled();
    emitSample({ lat: A.lat + 0.0012, lon: A.lon + lateralLon, heading: 0, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(navigation.status.value).toBe('recalculating');
    expect(navigation.progress.value?.offRoute).toBe(false);
    await flushPromises();
  });

  it('conserve la progression sur une boucle proche d’elle-même et réagit à un raccourci', async () => {
    const loopC: MapCoords = { lat: B.lat, lon: B.lon + 0.00025 };
    const loopD: MapCoords = { lat: A.lat, lon: B.lon + 0.00025 };
    const loopRoute: RouteOption = {
      id: 'loop',
      profile: 'car',
      distanceMeters: 1200,
      durationSeconds: 120,
      geometry: [A, B, loopC, loopD],
      steps: [],
    };
    const { navigation, calculateRoute, emitSample, start } = setup({
      route: loopRoute,
      destination: { ...destination, coords: loopD },
    });
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    const outbound = { lat: 45.763, lon: A.lon };
    const shortcut = { lat: 45.763, lon: loopD.lon };
    emitSample({ ...outbound, heading: 0, speed: 10 });
    const outboundProgress = navigation.progress.value?.progressMeters ?? 0;
    expect(outboundProgress).toBeGreaterThan(300);
    expect(outboundProgress).toBeLessThan(350);

    // Passage sur la branche de retour proche (raccourci) : la projection
    // globale sauterait de ~450 m, la fenêtre de continuité l'en empêche.
    emitSample({ ...shortcut, heading: 0, speed: 10 });
    expect(navigation.progress.value?.progressContinuityViolation).toBe(true);
    expect(navigation.progress.value?.offRoute).toBe(true);
    expect(navigation.progress.value?.arrived).toBe(false);
    expect(navigation.progress.value?.progressMeters).toBeCloseTo(outboundProgress, 0);
    expect(calculateRoute).not.toHaveBeenCalled();

    // Persistance sur la mauvaise branche : deuxième relevé hors corridor → recalcul.
    emitSample({ lat: 45.7625, lon: loopD.lon, heading: 0, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(navigation.status.value).toBe('recalculating');
    await flushPromises();
  });

  it('recalcule après un recul lent à faible allure le long de l’itinéraire', async () => {
    const { calculateRoute, emitSample, pointOnAB, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    emitSample({ ...pointOnAB(0.5), heading: 0, speed: 1.5 });
    emitSample({ ...pointOnAB(0.49), heading: 0, speed: 1.5 });
    emitSample({ ...pointOnAB(0.48), heading: 0, speed: 1.5 });
    emitSample({ ...pointOnAB(0.47), heading: 0, speed: 1.5 });
    expect(calculateRoute).not.toHaveBeenCalled();

    // Quatrième régression consécutive (~22 m au total) : recul confirmé.
    emitSample({ ...pointOnAB(0.46), heading: 0, speed: 1.5 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();
  });

  it('détecte un recul lent sans cap GPS quand le déplacement reste sous 2 m par relevé', async () => {
    const { navigation, calculateRoute, emitSample, advanceTime, start } = setup();
    calculateRoute.mockResolvedValue([reroutedRoute]);
    start();

    const stepLat = 1.5 / 111_195;
    const startLat = A.lat + 0.0025;
    emitSample({ lat: startLat, lon: A.lon, heading: null, speed: 10 });
    for (let index = 1; index <= 5; index += 1) {
      advanceTime(1000);
      emitSample({ lat: startLat - stepLat * index, lon: A.lon, heading: null, speed: 10 });
    }
    expect(navigation.heading.value).toBeNull();
    expect(calculateRoute).not.toHaveBeenCalled();
    // ~9 m de recul cumulé : seuil de régression atteint au sixième recul.
    advanceTime(1000);
    emitSample({ lat: startLat - stepLat * 6, lon: A.lon, heading: null, speed: 10 });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();
  });

  it('expose la qualité GNSS, la source de vitesse et maintient 0 km/h à l’arrêt (0.6.0)', () => {
    const { navigation, emitSample, start } = setup();
    start();

    emitSample({ lat: A.lat, lon: A.lon, accuracy: 4, speed: 0.2, speedAccuracy: 0.3 });
    expect(navigation.gnssQuality.value).toBe('excellent');
    expect(navigation.gnssRawAccuracyMeters.value).toBe(4);
    expect(navigation.speedMetersPerSecond.value).toBe(0);
    expect(navigation.isStationary.value).toBe(true);
    expect(navigation.speedSource.value).toBe('gnss');

    emitSample({ lat: A.lat + 0.000005, lon: A.lon, accuracy: 45, speed: null });
    expect(navigation.gnssQuality.value).toBe('poor');
    expect(navigation.gnssRawAccuracyMeters.value).toBe(45);

    navigation.stop();
    expect(navigation.gnssQuality.value).toBe('none');
    expect(navigation.speedSource.value).toBe('none');
    expect(navigation.isStationary.value).toBe(false);
  });

  it('conserve la vitesse exacte et la qualité GNSS du simulateur en simulation (0.6.0)', () => {
    const { navigation } = setup();
    expect(navigation.startSimulation({ route, destination })).toBe(true);
    expect(['excellent', 'good']).toContain(navigation.gnssQuality.value);
    expect(navigation.speedSource.value).toBe('gnss');
    expect(navigation.speedConfidence.value).toBe('high');
    navigation.stop();
  });

  it('transmet des options de suivi personnalisées sans reprise de cache GPS', () => {
    const custom = setup({
      watchOptions: { enableHighAccuracy: false, timeout: 5000, maximumAge: 250 },
    });
    custom.start();
    expect(custom.watchPosition.mock.calls[0][2]).toEqual({
      enableHighAccuracy: false,
      timeout: 5000,
      maximumAge: 250,
    });
  });

  it('lisse la position, expose précision filtrée et brute et bascule de source de vitesse (0.6.0)', () => {
    const base = 1_700_000_000_000;
    const { navigation, emitSample, advanceTime, start } = setup({ startTime: base });
    start();
    const stepNorth = 8 / 111_320;
    emitSample({ lat: A.lat, lon: A.lon, accuracy: 10, timestamp: base });
    expect(navigation.position.value).toEqual(A);
    expect(navigation.gnssQuality.value).toBe('good');
    expect(navigation.gnssRawAccuracyMeters.value).toBe(10);
    expect(navigation.filteredAccuracyMeters.value).toBe(10);
    expect(navigation.accuracyMeters.value).toBe(10);

    advanceTime(1000);
    const noisy = { lat: A.lat + stepNorth, lon: A.lon };
    emitSample({ lat: noisy.lat, lon: noisy.lon, accuracy: 10, speed: null, timestamp: base + 1000 });
    const rawOffset = haversineDistanceMeters(A, noisy);
    const filteredOffset = haversineDistanceMeters(A, navigation.position.value!);
    expect(filteredOffset).toBeGreaterThan(0);
    expect(filteredOffset).toBeLessThan(rawOffset * 0.6);
    expect(navigation.gnssRawAccuracyMeters.value).toBe(10);
    expect(navigation.filteredAccuracyMeters.value!).toBeLessThan(10);
    expect(navigation.accuracyMeters.value).toBe(navigation.filteredAccuracyMeters.value);
    expect(navigation.gnssQuality.value).toBe('good');
    expect(navigation.speedSource.value).toBe('derived');

    advanceTime(1000);
    emitSample({
      lat: A.lat + stepNorth * 2,
      lon: A.lon,
      accuracy: 5,
      speed: 2.9,
      speedAccuracy: 0.4,
      timestamp: base + 2000,
    });
    expect(navigation.gnssQuality.value).toBe('excellent');
    expect(['gnss', 'fused']).toContain(navigation.speedSource.value);
    expect(navigation.speedConfidence.value).toBe('high');

    advanceTime(1000);
    emitSample({
      lat: A.lat + stepNorth * 2 + 2 / 111_320,
      lon: A.lon,
      accuracy: 58,
      speed: null,
      timestamp: base + 3000,
    });
    expect(navigation.gnssQuality.value).toBe('poor');
    expect(navigation.gnssRawAccuracyMeters.value).toBe(58);
    expect(navigation.filteredAccuracyMeters.value!).toBeLessThan(58);
    expect(navigation.filteredAccuracyMeters.value!).toBeGreaterThanOrEqual(2);

    navigation.stop();
    expect(navigation.filteredAccuracyMeters.value).toBeNull();
    expect(navigation.gnssRawAccuracyMeters.value).toBeNull();
    expect(navigation.gnssQuality.value).toBe('none');
  });

  it('force traffic=false pour les profils non motorisés lors du recalcul', async () => {
    const { calculateRoute, emitSample, context, start } = setup({
      context: { profile: 'bicycle', traffic: true },
    });
    calculateRoute.mockResolvedValue([reroutedRoute]);
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();
    emitSample({ ...far });
    emitSample({ ...far });
    expect(context.profile).toBe('bicycle');
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      profile: 'bicycle',
      traffic: false,
      alternatives: 0,
    });
  });

  it('gère l’échec du recalcul, conserve l’ancien itinéraire et respecte la temporisation', async () => {
    const { navigation, calculateRoute, emitSample, advanceTime, start } = setup();
    calculateRoute.mockRejectedValue(
      new RoutingApiError(fr.routing.errorTimeout, 'timeout', 504),
    );
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();
    emitSample({ ...far });
    emitSample({ ...far });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    await flushPromises();

    expect(navigation.status.value).toBe('navigating');
    expect(navigation.route.value).toEqual(route);
    expect(navigation.rerouteError.value).toBe(fr.routing.errorTimeout);
    expect(navigation.rerouteCount.value).toBe(0);

    emitSample({ ...far });
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    advanceTime(4000);
    emitSample({ ...far });
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    await flushPromises();
  });

  it('signale l’absence de réseau sans appeler le routage', async () => {
    const { navigation, calculateRoute, emitSample, start } = setup();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();
    emitSample({ ...far });
    emitSample({ ...far });

    expect(calculateRoute).not.toHaveBeenCalled();
    expect(navigation.rerouteError.value).toBe(fr.navigation.rerouteOffline);
    expect(navigation.status.value).toBe('navigating');
  });

  it('déclare l’arrivée, libère le suivi GPS et annonce la destination', () => {
    const { navigation, remove, voice, wakeLock, emitSample, start } = setup();
    start();
    expect(wakeLock.acquire).toHaveBeenCalledTimes(1);
    emitSample({ lat: C.lat, lon: C.lon });

    expect(navigation.status.value).toBe('arrived');
    expect(navigation.isActive.value).toBe(true);
    expect(navigation.progress.value?.arrived).toBe(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(wakeLock.release).toHaveBeenCalledTimes(1);
    expect(voice.speak).toHaveBeenLastCalledWith(fr.navigation.voice.arrival, { interrupt: true });

    emitSample({ lat: A.lat, lon: A.lon });
    expect(navigation.position.value).toEqual({ lat: C.lat, lon: C.lon });

    navigation.stop();
    expect(navigation.status.value).toBe('idle');
    expect(navigation.route.value).toBeNull();
    expect(navigation.position.value).toBeNull();
    expect(voice.cancel).toHaveBeenCalled();
  });

  it('gère le refus GPS, la reprise sur relevé valide et Réessayer', () => {
    const { navigation, watchPosition, remove, emitSample, emitError, start } = setup();
    start();
    expect(watchPosition).toHaveBeenCalledTimes(1);

    emitError('denied');
    expect(navigation.gpsError.value).toBe('denied');
    expect(navigation.gpsPending.value).toBe(false);
    expect(navigation.notice.value).toBe(fr.navigation.gpsDenied);
    expect(navigation.status.value).toBe('navigating');
    expect(remove).not.toHaveBeenCalled();

    emitSample({ lat: A.lat, lon: A.lon });
    expect(navigation.gpsError.value).toBeNull();
    expect(navigation.notice.value).toBe('');

    emitError('unavailable');
    expect(navigation.gpsError.value).toBe('unavailable');
    expect(navigation.notice.value).toBe(fr.navigation.gpsUnavailable);

    navigation.retryGps();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(watchPosition).toHaveBeenCalledTimes(2);
    expect(navigation.gpsPending.value).toBe(true);
    expect(navigation.gpsError.value).toBeNull();
  });

  it('maintient l’écran allumé pendant la navigation, le recalcul et le libère à l’arrêt', async () => {
    const { navigation, calculateRoute, wakeLock, emitSample, start } = setup();
    calculateRoute.mockReturnValue(new Promise(() => undefined));
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();
    expect(wakeLock.acquire).toHaveBeenCalledTimes(1);
    expect(wakeLock.release).not.toHaveBeenCalled();

    emitSample({ ...far });
    emitSample({ ...far });
    expect(navigation.status.value).toBe('recalculating');
    expect(wakeLock.release).not.toHaveBeenCalled();

    navigation.stop();
    expect(wakeLock.release).toHaveBeenCalledTimes(1);
    expect(wakeLock.dispose).not.toHaveBeenCalled();
  });

  it('arrête la navigation, libère les ressources et ignore les relevés tardifs', () => {
    const { navigation, remove, voice, wakeLock, emitSample, watchPosition, start } = setup();
    start();
    emitSample({ lat: A.lat, lon: A.lon });
    navigation.stop();

    expect(navigation.status.value).toBe('idle');
    expect(navigation.isActive.value).toBe(false);
    expect(navigation.progress.value).toBeNull();
    expect(navigation.position.value).toBeNull();
    expect(navigation.heading.value).toBeNull();
    expect(navigation.notice.value).toBe('');
    expect(navigation.rerouteError.value).toBe('');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(wakeLock.release).toHaveBeenCalledTimes(1);
    expect(voice.cancel).toHaveBeenCalled();

    emitSample({ lat: B.lat, lon: B.lon });
    expect(navigation.position.value).toBeNull();

    navigation.dispose();
    expect(watchPosition).toHaveBeenCalledTimes(1);
  });

  it('ignore les relevés invalides et les erreurs hors navigation', () => {
    const { navigation, emitSample, emitError, start } = setup();
    emitError('denied');
    expect(navigation.gpsError.value).toBeNull();

    start();
    emitSample({ lat: Number.NaN, lon: 4.83 });
    emitSample({ lat: 95, lon: 4.83 });
    expect(navigation.position.value).toBeNull();
    expect(navigation.gpsPending.value).toBe(true);
    expect(navigation.progress.value).toBeNull();
  });

  it('ne redéclenche pas de recalcul pendant qu’une requête est en cours ni après l’arrivée', async () => {
    const { navigation, calculateRoute, emitSample, start } = setup();
    let resolveRoute!: (value: RouteOption[]) => void;
    calculateRoute.mockImplementation(
      () =>
        new Promise<RouteOption[]>(resolve => {
          resolveRoute = resolve;
        }),
    );
    const far: MapCoords = { lat: 45.76, lon: 4.85 };
    start();
    emitSample({ ...far });
    emitSample({ ...far });
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    emitSample({ ...far });
    emitSample({ ...far });
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    resolveRoute([reroutedRoute]);
    await flushPromises();
    expect(navigation.status.value).toBe('navigating');
    emitSample({ lat: C.lat, lon: C.lon });
    expect(navigation.status.value).toBe('arrived');
  });

  it('filtre les relevés GPS imprécis, obsolètes, hors ordre ou incohérents', () => {
    const base = 1_700_000_000_000;
    const { navigation, emitSample, advanceTime, start } = setup({ startTime: base });
    start();

    // Précision insuffisante (> 150 m).
    emitSample({ lat: A.lat, lon: A.lon, accuracy: 151, timestamp: base + 100 });
    expect(navigation.position.value).toBeNull();
    expect(navigation.gpsPending.value).toBe(true);

    // Relevé trop ancien (> 15 s).
    emitSample({ lat: A.lat, lon: A.lon, accuracy: 5, timestamp: base - 20_000 });
    expect(navigation.position.value).toBeNull();

    // Relevé valide.
    emitSample({ lat: A.lat, lon: A.lon, accuracy: 5, timestamp: base + 100 });
    expect(navigation.position.value).toEqual(A);
    expect(navigation.accuracyMeters.value).toBe(5);

    // Relevé reçu dans le désordre : ignoré.
    emitSample({ lat: A.lat + 0.0005, lon: A.lon, timestamp: base + 50 });
    expect(navigation.position.value).toEqual(A);

    // Saut physique impossible (~2,2 km en 1 s) : ignoré.
    advanceTime(1000);
    emitSample({ lat: A.lat + 0.02, lon: A.lon, timestamp: base + 1100 });
    expect(navigation.position.value).toEqual(A);

    // Saut isolé de ~1 km (≈ 1000 km/h sur 3,6 s), sous le garde-fou amont
    // (500 m/s) mais incohérent avec la trajectoire : le filtre robuste ne
    // téléporte pas la position sur un unique relevé précis.
    advanceTime(2600);
    emitSample({
      lat: A.lat + 0.009,
      lon: A.lon,
      accuracy: 5,
      speed: null,
      timestamp: base + 3700,
    });
    expect(haversineDistanceMeters(A, navigation.position.value!)).toBeLessThan(20);
    expect(navigation.gpsPending.value).toBe(false);
    expect(navigation.gpsStale.value).toBe(false);
    expect(navigation.filteredAccuracyMeters.value).not.toBeNull();
    expect(Number.isFinite(navigation.filteredAccuracyMeters.value!)).toBe(true);
    expect(navigation.filteredAccuracyMeters.value!).toBeGreaterThanOrEqual(2);

    // Retour sur la trajectoire : le candidat isolé est écarté, la position
    // reste proche de A et le relevé reste accepté.
    advanceTime(1000);
    emitSample({
      lat: A.lat + 0.0001,
      lon: A.lon,
      accuracy: 5,
      speed: 10,
      timestamp: base + 4700,
    });
    expect(haversineDistanceMeters(A, navigation.position.value!)).toBeLessThan(30);
    navigation.stop();
  });

  it('signale un GPS obsolète après le délai sans relevé puis le réinitialise', () => {
    vi.useFakeTimers();
    const { navigationStorage } = createTestStorage();
    const { navigation, emitSample, emitError, start } = setup({
      storage: navigationStorage,
      gpsStaleTimeoutMs: 2000,
    });
    start();
    expect(navigation.gpsStale.value).toBe(false);
    expect(navigation.gpsPending.value).toBe(true);

    vi.advanceTimersByTime(1999);
    expect(navigation.gpsStale.value).toBe(false);

    vi.advanceTimersByTime(1);
    expect(navigation.gpsStale.value).toBe(true);
    expect(navigation.gpsPending.value).toBe(false);
    expect(navigation.notice.value).toBe(fr.navigation.gpsStale);

    emitSample({ lat: A.lat, lon: A.lon });
    expect(navigation.gpsStale.value).toBe(false);
    expect(navigation.notice.value).toBe('');

    vi.advanceTimersByTime(2000);
    expect(navigation.gpsStale.value).toBe(true);

    emitError('denied');
    expect(navigation.gpsStale.value).toBe(false);
    expect(navigation.gpsError.value).toBe('denied');
    expect(navigation.notice.value).toBe(fr.navigation.gpsDenied);
    vi.advanceTimersByTime(5000);
    expect(navigation.gpsStale.value).toBe(false);
    navigation.stop();
  });

  it('détecte l’arrivée par dépassement à haute vitesse et efface la navigation persistée', () => {
    const { raw, navigationStorage } = createTestStorage();
    const { navigation, emitSample, remove, start } = setup({ storage: navigationStorage });
    start();
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).not.toBeNull();

    const pastC = { lat: C.lat, lon: C.lon + 0.001 };
    emitSample({ ...pastC, speed: 277.8, heading: 90, timestamp: 100_000 });

    expect(navigation.status.value).toBe('arrived');
    expect(navigation.progress.value?.arrived).toBe(true);
    expect(navigation.progress.value?.remainingMeters).toBe(0);
    expect(navigation.progress.value?.progressRatio).toBe(1);
    expect(navigation.progress.value?.offRoute).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
  });

  it('persiste la navigation, la restaure après rafraîchissement et l’efface à l’arrêt', () => {
    const { raw, navigationStorage } = createTestStorage();
    const first = setup({
      storage: navigationStorage,
      context: {
        profile: 'motorcycle',
        avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
        traffic: true,
      },
    });
    first.start();
    first.emitSample({
      lat: A.lat + 0.001,
      lon: A.lon,
      heading: 35,
      speed: 12.5,
      accuracy: 7,
      timestamp: 100_000,
    });
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).not.toBeNull();

    // Un démontage (changement d'onglet) conserve la navigation persistée.
    first.navigation.dispose();
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).not.toBeNull();

    const second = setup({ storage: navigationStorage });
    expect(second.navigation.status.value).toBe('idle');
    const restored = second.navigation.restore();
    expect(restored).not.toBeNull();
    expect(restored?.context).toEqual({
      profile: 'motorcycle',
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
      traffic: true,
    });
    expect(second.navigation.status.value).toBe('navigating');
    expect(second.navigation.route.value).toEqual(route);
    expect(second.navigation.destination.value).toEqual(destination);
    expect(second.navigation.position.value).toEqual({ lat: A.lat + 0.001, lon: A.lon });
    expect(second.navigation.heading.value).toBe(35);
    expect(second.navigation.speedMetersPerSecond.value).toBe(12.5);
    expect(second.navigation.accuracyMeters.value).toBe(7);
    expect(second.navigation.progress.value).not.toBeNull();
    expect(second.watchPosition).toHaveBeenCalledTimes(1);
    expect(second.wakeLock.acquire).toHaveBeenCalledTimes(1);

    // Une seconde restauration pendant la navigation est ignorée.
    expect(second.navigation.restore()).toBeNull();

    second.navigation.stop();
    expect(second.navigation.status.value).toBe('idle');
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
    expect(setup({ storage: navigationStorage }).navigation.restore()).toBeNull();
  });

  it('diffère les écritures rapprochées et les force au pagehide', () => {
    const { raw, navigationStorage } = createTestStorage(1000);
    const { navigation, emitSample, advanceTime, start } = setup({
      storage: navigationStorage,
    });
    start();
    advanceTime(100);
    emitSample({ lat: A.lat + 0.001, lon: A.lon, timestamp: 100_100 });

    // L'écriture rapprochée est encore en attente : le stockage garde l'état initial.
    expect(navigationStorage.load(100_100)?.position).toBeNull();

    window.dispatchEvent(new Event('pagehide'));
    expect(navigationStorage.load(100_100)?.position).toEqual({
      lat: A.lat + 0.001,
      lon: A.lon,
    });

    navigation.stop();
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
  });

  it('simule une navigation complète sans GPS réel, sans persistance, jusqu’à l’arrivée', () => {
    vi.useFakeTimers();
    const { raw, navigationStorage } = createTestStorage();
    const { navigation, watchPosition, voice, wakeLock, calculateRoute, advanceTime } = setup({
      storage: navigationStorage,
      simulationTimeScale: 10,
      simulationTickMs: 200,
    });

    const started = navigation.startSimulation({ route, destination });
    expect(started).toBe(true);
    expect(navigation.simulationTimeScale.value).toBe(10);
    expect(navigation.simulationActive.value).toBe(true);
    expect(navigation.status.value).toBe('navigating');
    expect(navigation.isActive.value).toBe(true);
    expect(navigation.gpsPending.value).toBe(false);
    expect(watchPosition).not.toHaveBeenCalled();
    expect(voice.speak).toHaveBeenCalledWith(step0.verbalInstruction, { interrupt: true });
    expect(navigation.position.value).toEqual(A);
    expect(navigation.speedMetersPerSecond.value).toBe(0);
    expect(navigation.heading.value).not.toBeNull();
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();

    // Réessayer le GPS n'a aucun effet pendant une simulation.
    navigation.retryGps();
    expect(watchPosition).not.toHaveBeenCalled();

    let ticks = 0;
    let sawProgress = false;
    while (navigation.status.value !== 'arrived' && ticks < 400) {
      advanceTime(200);
      vi.advanceTimersByTime(200);
      ticks += 1;
      const arrived = navigation.progress.value?.arrived === true;
      if (!arrived && (navigation.progress.value?.progressMeters ?? 0) > 50) {
        sawProgress = true;
        expect(navigation.simulationActive.value).toBe(true);
        expect(navigation.gpsStale.value).toBe(false);
        expect(navigation.gpsError.value).toBeNull();
        expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
      }
    }

    expect(ticks).toBeLessThan(400);
    expect(sawProgress).toBe(true);
    expect(navigation.status.value).toBe('arrived');
    expect(navigation.simulationActive.value).toBe(false);
    expect(navigation.progress.value?.arrived).toBe(true);
    expect(navigation.progress.value?.progressRatio).toBeGreaterThan(0.9);
    expect(navigation.speedMetersPerSecond.value).not.toBeNull();
    expect(navigation.progress.value?.distanceFromRouteMeters).toBeLessThan(1);
    expect(watchPosition).not.toHaveBeenCalled();
    expect(calculateRoute, 'aucun recalcul réseau pendant la simulation').not.toHaveBeenCalled();
    expect(raw.getItem(NAVIGATION_STORAGE_KEY)).toBeNull();
    expect(wakeLock.acquire).toHaveBeenCalledTimes(1);
    expect(wakeLock.release).toHaveBeenCalledTimes(1);
    expect(voice.speak).toHaveBeenLastCalledWith(fr.navigation.voice.arrival, { interrupt: true });

    const arrivedPosition = navigation.position.value;
    advanceTime(400);
    vi.advanceTimersByTime(400);
    expect(navigation.position.value).toEqual(arrivedPosition);
    expect(navigation.status.value).toBe('arrived');
  });

  it('démarre la simulation en temps réel (×1) et accélère en direct jusqu’à ×10', () => {
    vi.useFakeTimers();
    const { navigation, watchPosition, advanceTime } = setup({ simulationTickMs: 200 });
    expect(navigation.simulationTimeScale.value).toBe(1);

    expect(navigation.startSimulation({ route, destination })).toBe(true);
    expect(navigation.simulationTimeScale.value).toBe(1);

    // Deux secondes réelles en temps réel : la progression reste celle d’un
    // véhicule qui accélère depuis l’arrêt (quelques mètres), pas ×10.
    for (let index = 0; index < 10; index += 1) {
      advanceTime(200);
      vi.advanceTimersByTime(200);
    }
    const realtimeProgress = navigation.progress.value?.progressMeters ?? 0;
    expect(realtimeProgress).toBeGreaterThan(0);
    expect(realtimeProgress).toBeLessThan(25);
    expect(navigation.status.value).toBe('navigating');

    expect(navigation.setSimulationTimeScale(10)).toBe(10);
    expect(navigation.simulationTimeScale.value).toBe(10);
    let ticks = 0;
    while (navigation.status.value !== 'arrived' && ticks < 200) {
      advanceTime(200);
      vi.advanceTimersByTime(200);
      ticks += 1;
      expect(navigation.speedMetersPerSecond.value ?? 0).toBeLessThanOrEqual(33 / 3.6);
    }
    expect(ticks).toBeLessThan(200);
    expect(navigation.status.value).toBe('arrived');
    // À l’arrivée, le multiplicateur revient à la valeur de base (×1).
    expect(navigation.simulationTimeScale.value).toBe(1);
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('borne la vitesse de simulation et la réinitialise au démarrage et à l’arrêt', () => {
    vi.useFakeTimers();
    const { navigation, advanceTime } = setup({
      simulationTimeScale: 4,
      simulationTickMs: 200,
    });
    expect(navigation.simulationTimeScale.value).toBe(4);
    expect(navigation.startSimulation({ route, destination })).toBe(true);
    expect(navigation.simulationTimeScale.value).toBe(4);
    advanceTime(200);
    vi.advanceTimersByTime(200);
    expect(navigation.setSimulationTimeScale(2)).toBe(2);
    expect(navigation.setSimulationTimeScale(5)).toBe(5);
    expect(navigation.setSimulationTimeScale(50)).toBe(10);
    expect(navigation.setSimulationTimeScale(0)).toBe(1);
    expect(navigation.simulationTimeScale.value).toBe(1);
    expect(navigation.setSimulationTimeScale(7)).toBe(7);

    navigation.stop();
    expect(navigation.status.value).toBe('idle');
    expect(navigation.simulationTimeScale.value).toBe(4);

    // Un nouveau démarrage repart de la valeur de base, pas du dernier réglage.
    expect(navigation.startSimulation({ route, destination })).toBe(true);
    expect(navigation.simulationTimeScale.value).toBe(4);
  });

  it('arrête la simulation proprement et ignore les ticks restants', () => {
    vi.useFakeTimers();
    const { navigation, watchPosition, advanceTime } = setup({
      simulationTimeScale: 10,
      simulationTickMs: 200,
    });
    expect(navigation.startSimulation({ route, destination })).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      advanceTime(200);
      vi.advanceTimersByTime(200);
    }
    expect(navigation.position.value).not.toBeNull();
    expect(navigation.progress.value?.progressMeters).toBeGreaterThan(0);

    navigation.stop();
    expect(navigation.status.value).toBe('idle');
    expect(navigation.simulationActive.value).toBe(false);
    expect(navigation.position.value).toBeNull();
    expect(navigation.progress.value).toBeNull();

    advanceTime(2000);
    vi.advanceTimersByTime(2000);
    expect(navigation.status.value).toBe('idle');
    expect(navigation.position.value).toBeNull();
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('refuse de démarrer la simulation avec une géométrie inutilisable', () => {
    const { navigation, watchPosition } = setup();
    const started = navigation.startSimulation({
      route: { ...route, geometry: [] },
      destination,
    });
    expect(started).toBe(false);
    expect(navigation.status.value).toBe('idle');
    expect(navigation.simulationActive.value).toBe(false);
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('libère l’index préparé au changement d’itinéraire et à l’arrêt', () => {
    const base = new JsGeoEngine();
    const handles: RouteIndexHandle[] = [];
    const engine: GeoEngine = {
      kind: 'js',
      haversineMeters: base.haversineMeters.bind(base),
      bearingDegrees: base.bearingDegrees.bind(base),
      normalizeBearing: base.normalizeBearing.bind(base),
      createRouteIndex: geometry => {
        const handle = base.createRouteIndex(geometry);
        if (handle) handles.push(handle);
        return handle;
      },
    };
    setGeoEngine(engine);
    const { navigation, emitSample } = setup();
    // Objets neufs pour ne pas hériter d'itinéraires préparés d'autres tests.
    const freshRoute: RouteOption = {
      ...route,
      id: 'index-test-route',
      geometry: route.geometry.map(point => ({ ...point })),
      steps: route.steps?.map(step => ({ ...step })),
    };
    const freshReroute: RouteOption = {
      ...reroutedRoute,
      id: 'index-test-reroute',
      geometry: reroutedRoute.geometry.map(point => ({ ...point })),
      steps: reroutedRoute.steps?.map(step => ({ ...step })),
    };

    navigation.start({ route: freshRoute, destination });
    emitSample();
    expect(handles).toHaveLength(1);
    expect(handles[0].disposed).toBe(false);

    // Changement d’itinéraire via une nouvelle simulation : l’ancien index est libéré.
    expect(navigation.startSimulation({ route: freshReroute, destination })).toBe(true);
    expect(handles).toHaveLength(2);
    expect(handles[0].disposed).toBe(true);
    expect(handles[1].disposed).toBe(false);

    // Arrêt : libère l’index du nouvel itinéraire.
    navigation.stop();
    expect(handles[1].disposed).toBe(true);

    // Redémarrage sur le même itinéraire : un nouvel index est recréé.
    navigation.start({ route: freshRoute, destination });
    emitSample();
    expect(handles).toHaveLength(3);
    expect(handles[2].disposed).toBe(false);
    navigation.stop();
    expect(handles[2].disposed).toBe(true);
  });
});
