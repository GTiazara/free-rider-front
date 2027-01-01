import { describe, expect, it } from 'vitest';
import type { MapCoords } from '@/types/geo';
import type { RouteOption, RouteStep } from '@/types/routing';
import {
  bearingDegrees,
  computeNavigationState,
  createVoiceAnnouncementState,
  deriveGpsSpeedMetersPerSecond,
  haversineDistanceMeters,
  isPlausibleGpsMove,
  selectVoiceAnnouncement,
  type NavigationState,
  type VoiceAnnouncementState,
} from './navigation';
import {
  computeSmoothingDurationMs,
  createNavigationPose,
  easeOutCubic,
  interpolateNavigationPose,
  navigationZoomForSpeed,
  shortestHeadingDelta,
  type NavigationPose,
} from './navigationSmoothing';
import {
  createNavigationSimulation,
  DEFAULT_SIMULATION_TIME_SCALE,
  MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND,
  MAX_SIMULATION_TIME_SCALE,
  normalizeSimulationTimeScale,
  SIMULATION_GPS_ACCURACY_METERS,
  SIMULATION_TIME_SCALE_OPTIONS,
} from './navigationSimulation';

// Itinéraire simulé A → B : ~1,3 km plein est, en deux étapes.
const A: MapCoords = { lat: 45.75, lon: 4.83 };
const MID: MapCoords = { lat: 45.75, lon: 4.838 };
const B: MapCoords = { lat: 45.75, lon: 4.847 };
const ROUTE_LENGTH = haversineDistanceMeters(A, MID) + haversineDistanceMeters(MID, B);

const step0: RouteStep = {
  index: 0,
  instruction: 'Continuez tout droit',
  verbalInstruction: 'Continuez tout droit',
  distanceMeters: 620,
  durationSeconds: 60,
  geometryIndex: 0,
  endGeometryIndex: 1,
  streetNames: [],
  maneuverType: 1,
  roundaboutExitCount: null,
  lanes: [],
  speedLimitKmh: 50,
};

const step1: RouteStep = {
  index: 1,
  instruction: 'Tournez légèrement à droite',
  verbalInstruction: 'Tournez légèrement à droite',
  distanceMeters: 700,
  durationSeconds: 60,
  geometryIndex: 1,
  endGeometryIndex: 2,
  streetNames: [],
  maneuverType: 10,
  roundaboutExitCount: null,
  lanes: [],
  speedLimitKmh: 90,
};

const route: RouteOption = {
  id: 'simulation',
  profile: 'car',
  distanceMeters: Math.round(ROUTE_LENGTH),
  durationSeconds: 120,
  geometry: [A, MID, B],
  steps: [step0, step1],
};

function pointAtDistance(distanceMeters: number): MapCoords {
  const ratio = distanceMeters / ROUTE_LENGTH;
  return {
    lat: A.lat,
    lon: A.lon + (B.lon - A.lon) * ratio,
  };
}

interface SimulationResult {
  samples: Array<{
    elapsedSeconds: number;
    position: MapCoords;
    navigation: NavigationState;
    derivedSpeed: number | null;
  }>;
  announcements: Array<{ kind: string; stepIndex: number | null; text: string }>;
  arrivalAnnouncements: number;
  arrived: boolean;
}

function simulateRoute(
  speedKmh: number,
  frequencyHz: number,
  options: { maxSamples?: number } = {},
): SimulationResult {
  const speedMetersPerSecond = speedKmh / 3.6;
  const dtSeconds = 1 / frequencyHz;
  const dtMs = dtSeconds * 1000;
  const samples: SimulationResult['samples'] = [];
  const announcements: SimulationResult['announcements'] = [];
  let voiceState: VoiceAnnouncementState = createVoiceAnnouncementState(true);
  let previousPosition: MapCoords | null = null;
  let previousProgress = 0;
  let previousRemaining = Number.POSITIVE_INFINITY;
  let arrived = false;
  let arrivalAnnouncements = 0;

  const maxSamples =
    options.maxSamples ??
    Math.ceil(ROUTE_LENGTH / Math.max(speedMetersPerSecond * dtSeconds, 1e-6)) + 4;

  for (let index = 0; index < maxSamples; index += 1) {
    const elapsedSeconds = index * dtSeconds;
    const position = pointAtDistance(speedMetersPerSecond * elapsedSeconds);

    let derivedSpeed: number | null = null;
    if (previousPosition) {
      const moved = haversineDistanceMeters(previousPosition, position);
      expect(isPlausibleGpsMove(previousPosition, position, dtMs)).toBe(true);
      derivedSpeed = deriveGpsSpeedMetersPerSecond(moved, dtMs);
      if (speedMetersPerSecond > 0 && speedMetersPerSecond <= 500) {
        expect(derivedSpeed).not.toBeNull();
        expect(derivedSpeed!).toBeGreaterThan(speedMetersPerSecond * 0.97);
        expect(derivedSpeed!).toBeLessThan(speedMetersPerSecond * 1.03);
      }
    }

    const navigation = computeNavigationState(route, position);
    expect(navigation.hasFix).toBe(true);
    expect(navigation.progressMeters).toBeGreaterThanOrEqual(previousProgress - 0.01);
    expect(navigation.remainingMeters).toBeLessThanOrEqual(previousRemaining + 0.01);
    if (!navigation.arrived) {
      expect(navigation.distanceFromRouteMeters).toBeLessThan(1);
      expect(navigation.offRoute).toBe(false);
      expect(navigation.progressRatio).toBeGreaterThanOrEqual(0);
      expect(navigation.progressRatio).toBeLessThanOrEqual(1);
      expect(Number.isFinite(navigation.remainingDurationSeconds)).toBe(true);
    }
    previousProgress = navigation.progressMeters;
    previousRemaining = navigation.remainingMeters;

    const voice = selectVoiceAnnouncement(navigation, voiceState);
    voiceState = voice.state;
    if (voice.announcement) {
      announcements.push({
        kind: voice.announcement.kind,
        stepIndex: voice.announcement.stepIndex,
        text: voice.announcement.text,
      });
      if (voice.announcement.kind === 'arrival') arrivalAnnouncements += 1;
    }

    samples.push({ elapsedSeconds, position, navigation, derivedSpeed });
    previousPosition = position;

    if (navigation.arrived) {
      arrived = true;
      break;
    }
  }

  return { samples, announcements, arrivalAnnouncements, arrived };
}

describe('simulation de navigation A → B à vitesses variées', () => {
  it.each([
    [5, 1],
    [5, 10],
    [50, 1],
    [50, 10],
    [130, 1],
    [130, 10],
    [1000, 1],
    [1000, 10],
  ])(
    'parcourt l’itinéraire à %i km/h avec des relevés à %i Hz sans saut ni incohérence',
    (speedKmh, frequencyHz) => {
      const result = simulateRoute(speedKmh, frequencyHz);

      expect(result.arrived).toBe(true);
      const first = result.samples[0].navigation;
      const last = result.samples[result.samples.length - 1].navigation;
      expect(first.progressMeters).toBeCloseTo(0, 1);
      expect(first.remainingMeters).toBeCloseTo(ROUTE_LENGTH, 1);
      expect(last.arrived).toBe(true);
      expect(last.offRoute).toBe(false);
      // Arrivée soit par le seuil de 25 m avant la destination, soit par dépassement (reste 0).
      expect(last.remainingMeters).toBeGreaterThanOrEqual(0);
      expect(last.remainingMeters).toBeLessThanOrEqual(25);
      expect(last.progressRatio).toBeGreaterThanOrEqual(1 - 25 / ROUTE_LENGTH - 1e-9);
      expect(last.progressRatio).toBeLessThanOrEqual(1);
      expect(last.currentStepIndex).toBe(1);

      // L'arrivée n'est annoncée qu'une seule fois, et les annonces restent bornées.
      expect(result.arrivalAnnouncements).toBe(1);
      expect(result.announcements.filter(item => item.kind === 'arrival')).toHaveLength(1);
      expect(result.announcements.length).toBeLessThanOrEqual(3 * route.steps!.length + 1);
      for (const announcement of result.announcements) {
        expect(announcement.text.trim().length).toBeGreaterThan(0);
      }

      // Durée simulée cohérente avec la vitesse (seuil d'arrivée de 25 m et pas d'échantillonnage).
      const finalElapsed = result.samples[result.samples.length - 1].elapsedSeconds;
      const speedMetersPerSecond = speedKmh / 3.6;
      const expectedElapsed = ROUTE_LENGTH / speedMetersPerSecond;
      const lowerBound = expectedElapsed - 25 / speedMetersPerSecond - 1 / frequencyHz - 1e-6;
      const upperBound = expectedElapsed + 2 / frequencyHz + 0.05;
      expect(finalElapsed).toBeGreaterThanOrEqual(lowerBound);
      expect(finalElapsed).toBeLessThanOrEqual(upperBound);
    },
  );

  it('conserve la fluidité d’affichage (pose lissée à 60 i/s) pour chaque vitesse et fréquence', () => {
    const heading = bearingDegrees(A, B);
    const speeds = [5, 50, 130, 1000];
    const frequencies = [1, 10];

    for (const speedKmh of speeds) {
      const speedMetersPerSecond = speedKmh / 3.6;
      for (const frequencyHz of frequencies) {
        const dtSeconds = 1 / frequencyHz;
        const stepDistance = speedMetersPerSecond * dtSeconds;
        const zoom = navigationZoomForSpeed(speedMetersPerSecond);
        expect(zoom).toBeLessThanOrEqual(17);
        if (speedKmh === 1000) expect(zoom).toBeCloseTo(9, 1);

        const metersPerPixel =
          (156543.03392 * Math.cos((A.lat * Math.PI) / 180)) / 2 ** zoom;
        const durationMs = computeSmoothingDurationMs(stepDistance, speedMetersPerSecond);
        expect(durationMs).toBeGreaterThanOrEqual(120);
        expect(durationMs).toBeLessThanOrEqual(800);

        const from = createNavigationPose(
          pointAtDistance(0),
          heading,
          speedMetersPerSecond,
          0,
          17,
        );
        const to = createNavigationPose(
          pointAtDistance(stepDistance),
          heading,
          speedMetersPerSecond,
          0,
          17,
        );

        let previousPose: NavigationPose = from;
        let maxPixelStep = 0;
        const frames = Math.ceil(durationMs / (1000 / 60));
        for (let frame = 1; frame <= frames; frame += 1) {
          const t = Math.min(1, (frame * (1000 / 60)) / durationMs);
          const pose = interpolateNavigationPose(from, to, easeOutCubic(t));
          const moved = haversineDistanceMeters(
            { lat: previousPose.lat, lon: previousPose.lon },
            { lat: pose.lat, lon: pose.lon },
          );
          maxPixelStep = Math.max(maxPixelStep, moved / metersPerPixel);
          previousPose = pose;
        }
        // À 60 i/s, le marqueur se déplace de moins de 2 px par frame, même à 1000 km/h.
        expect(maxPixelStep).toBeLessThan(2);
        // En fin d'animation, la pose reproduit exactement la cible.
        expect(previousPose.lat).toBeCloseTo(to.lat, 9);
        expect(previousPose.lon).toBeCloseTo(to.lon, 9);
        expect(previousPose.zoom).toBeCloseTo(to.zoom, 9);
        expect(previousPose.heading).toBeCloseTo(heading, 6);
      }
    }
  });

  it('tourne le cap par le plus court chemin sans à-coup autour de 0°/360°', () => {
    const from = createNavigationPose({ lat: A.lat, lon: A.lon }, 350, 10, 0, 17);
    const to = createNavigationPose({ lat: A.lat, lon: A.lon + 0.00004 }, 10, 10, 0, 17);
    const durationMs = computeSmoothingDurationMs(4.5, 10);
    expect(durationMs).toBe(450);
    const frames = Math.ceil(durationMs / (1000 / 60));
    let previousHeading = from.heading;
    let maxHeadingStep = 0;
    for (let frame = 1; frame <= frames; frame += 1) {
      const t = Math.min(1, (frame * (1000 / 60)) / durationMs);
      const pose = interpolateNavigationPose(from, to, easeOutCubic(t));
      const delta = Math.abs(shortestHeadingDelta(previousHeading, pose.heading));
      maxHeadingStep = Math.max(maxHeadingStep, delta);
      // Le cap reste dans l'arc court [350°, 360°] ∪ [0°, 10°].
      const inShortArc = pose.heading >= 349.999 || pose.heading <= 10.001;
      expect(inShortArc).toBe(true);
      previousHeading = pose.heading;
    }
    expect(maxHeadingStep).toBeLessThan(3);
    expect(previousHeading).toBeGreaterThanOrEqual(9.999);
    expect(previousHeading).toBeLessThanOrEqual(10.001);
  });

  it('gère un relevé manqué à 1000 km/h (0,5 Hz) grâce au corridor de dépassement', () => {
    const speedKmh = 1000;
    const speedMetersPerSecond = speedKmh / 3.6;
    const intervalSeconds = 2;
    const result = simulateRoute(speedKmh, 0.5);

    expect(result.arrived).toBe(true);
    const last = result.samples[result.samples.length - 1];
    expect(last.navigation.arrived).toBe(true);
    expect(last.navigation.remainingMeters).toBe(0);
    // Le dernier pas dépasse la destination de moins de 1 km : corridor accepté.
    const overshoot = speedMetersPerSecond * intervalSeconds;
    expect(overshoot).toBeLessThanOrEqual(1000);
    expect(result.arrivalAnnouncements).toBe(1);

    // Chaque saut de 556 m en 2 s reste plausible pour le filtre GPS.
    for (let index = 1; index < result.samples.length; index += 1) {
      const previous = result.samples[index - 1].position;
      const current = result.samples[index].position;
      expect(isPlausibleGpsMove(previous, current, intervalSeconds * 1000)).toBe(true);
    }
  });

  it('couvre les cas extrêmes : arrêt, glitch GPS, hors corridor et vitesse aberrante', () => {
    // Arrêt complet : position stable, vitesse dérivée nulle, aucun mouvement de caméra.
    const stationary = simulateRoute(0, 1, { maxSamples: 3 });
    expect(stationary.arrived).toBe(false);
    expect(stationary.samples.every(sample => sample.navigation.progressMeters === 0)).toBe(true);
    expect(deriveGpsSpeedMetersPerSecond(0, 1000)).toBeNull();
    expect(computeSmoothingDurationMs(0, 0)).toBe(120);
    expect(navigationZoomForSpeed(0)).toBe(17);

    // Glitch GPS : saut de ~1,1 km en 100 ms, rejeté par le filtre anti-saut.
    const glitch = { lat: A.lat + 0.01, lon: A.lon };
    expect(isPlausibleGpsMove(A, glitch, 100)).toBe(false);

    // Saut de 1000 km/h (278 m en 1 s) : accepté.
    expect(isPlausibleGpsMove(A, pointAtDistance(278), 1000)).toBe(true);

    // Dépassement au-delà du corridor de 1 km : pas d'arrivée prématurée.
    const beyond = computeNavigationState(route, pointAtDistance(ROUTE_LENGTH + 1200));
    expect(beyond.arrived).toBe(false);
    expect(beyond.offRoute).toBe(true);
    // Juste dans le corridor (900 m après la destination) : arrivée par dépassement.
    const withinCorridor = computeNavigationState(route, pointAtDistance(ROUTE_LENGTH + 900));
    expect(withinCorridor.arrived).toBe(true);
    expect(withinCorridor.remainingMeters).toBe(0);
    expect(withinCorridor.offRoute).toBe(false);

    // Vitesse aberrante (2000 km/h ≈ 556 m/s) : la vitesse dérivée est rejetée
    // (sanitisée) mais la navigation continue sans exception.
    const aberrant = simulateRoute(2000, 1);
    expect(aberrant.arrived).toBe(true);
    expect(aberrant.samples.some(sample => sample.derivedSpeed !== null)).toBe(false);
  });
});

describe('générateur de simulation de navigation', () => {
  const TURN: MapCoords = { lat: A.lat, lon: 4.838 };

  const turningRoute: RouteOption = {
    id: 'tournant',
    profile: 'car',
    distanceMeters: 900,
    durationSeconds: 90,
    geometry: [A, TURN, B],
    steps: [
      { ...step0, geometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 50 },
      { ...step1, geometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 50 },
    ],
  };

  it('respecte les limitations par portion avant la limite grossière de l’étape', () => {
    const portionRoute: RouteOption = {
      id: 'portions',
      profile: 'car',
      distanceMeters: Math.round(ROUTE_LENGTH),
      durationSeconds: 90,
      geometry: [A, MID, B],
      steps: [
        {
          ...step0,
          geometryIndex: 0,
          endGeometryIndex: 2,
          speedLimitKmh: 50,
        },
      ],
      speedLimits: [
        { startGeometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 30 },
        { startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 50 },
      ],
    };
    const sim = createNavigationSimulation(portionRoute, { timeScale: 1 });
    expect(sim).not.toBeNull();
    const firstSegmentLength = haversineDistanceMeters(A, MID);
    let sample = sim!.sample();
    // Monte à 30 km/h sur la première portion (limitée à 30) et n'y dépasse pas.
    for (let index = 0; index < 700; index += 1) {
      sample = sim!.advance(200);
      if (sample.travelledMeters < firstSegmentLength - 2) {
        expect(sample.speedMetersPerSecond).toBeLessThanOrEqual(30 / 3.6 + 0.15);
      }
      if (sample.travelledMeters > firstSegmentLength + 40) break;
    }
    // Passée sur la portion à 50 km/h, la vitesse cible augmente.
    expect(sample.travelledMeters).toBeGreaterThan(firstSegmentLength);
    let fastest = 0;
    for (let index = 0; index < 120; index += 1) {
      sample = sim!.advance(200);
      fastest = Math.max(fastest, sample.speedMetersPerSecond);
      if (sample.arrived) break;
    }
    expect(fastest).toBeGreaterThan(42 / 3.6);
    expect(fastest).toBeLessThanOrEqual(50 / 3.6 + 0.15);
  });

  it('refuse les géométries inutilisables', () => {
    expect(createNavigationSimulation({ ...route, geometry: [] })).toBeNull();
    expect(createNavigationSimulation({ ...route, geometry: [A] })).toBeNull();
    expect(createNavigationSimulation({ ...route, geometry: [A, A] })).toBeNull();
    expect(
      createNavigationSimulation({
        ...route,
        geometry: [A, { lat: 200, lon: 4.83 }],
      }),
    ).toBeNull();
  });

  it('parcourt l’itinéraire du départ à l’arrivée avec des relevés réalistes et plausibles', () => {
    const sim = createNavigationSimulation(turningRoute, { timeScale: 10 });
    expect(sim).not.toBeNull();
    expect(sim!.timeScale).toBeCloseTo(10, 5);
    expect(sim!.routeLengthMeters).toBeCloseTo(
      haversineDistanceMeters(A, TURN) + haversineDistanceMeters(TURN, B),
      0,
    );

    const initial = sim!.sample();
    expect(initial.position.lat).toBeCloseTo(A.lat, 6);
    expect(initial.position.lon).toBeCloseTo(A.lon, 6);
    expect(initial.speedMetersPerSecond).toBe(0);
    expect(initial.accuracyMeters).toBe(SIMULATION_GPS_ACCURACY_METERS);
    expect(initial.travelledMeters).toBe(0);
    expect(initial.arrived).toBe(false);
    expect(shortestHeadingDelta(initial.heading, bearingDegrees(A, TURN))).toBeCloseTo(0, 0);

    let previous = initial;
    let maxSpeed = 0;
    let maxEffectiveSpeed = 0;
    let sawEast = false;
    let sawNorth = false;
    let ticks = 0;
    const maxTicks = 300;
    while (!sim!.done && ticks < maxTicks) {
      const next = sim!.advance(200);
      ticks += 1;
      expect(next.travelledMeters).toBeGreaterThanOrEqual(previous.travelledMeters - 1e-6);
      expect(next.speedMetersPerSecond).toBeGreaterThanOrEqual(0);
      expect(next.speedMetersPerSecond).toBeLessThanOrEqual(50 / 3.6 + 0.01);
      maxSpeed = Math.max(maxSpeed, next.speedMetersPerSecond);
      const moved = haversineDistanceMeters(previous.position, next.position);
      const effectiveSpeed = moved / 0.2;
      maxEffectiveSpeed = Math.max(maxEffectiveSpeed, effectiveSpeed);
      expect(isPlausibleGpsMove(previous.position, next.position, 200)).toBe(true);
      if (next.travelledMeters > 20 && next.travelledMeters < sim!.routeLengthMeters * 0.6) {
        if (Math.abs(shortestHeadingDelta(next.heading, bearingDegrees(A, TURN))) < 5) {
          sawEast = true;
        }
      }
      if (next.travelledMeters > sim!.routeLengthMeters - 40) {
        if (Math.abs(shortestHeadingDelta(next.heading, bearingDegrees(TURN, B))) < 5) {
          sawNorth = true;
        }
      }
      previous = next;
    }

    expect(sim!.done).toBe(true);
    expect(ticks).toBeLessThan(maxTicks);
    expect(maxSpeed).toBeGreaterThan(40 / 3.6);
    expect(maxEffectiveSpeed).toBeLessThanOrEqual(
      MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND + 0.5,
    );
    expect(sawEast, 'cap est sur le premier tronçon').toBe(true);
    expect(sawNorth, 'cap nord après le virage').toBe(true);

    const final = sim!.sample();
    expect(final.arrived).toBe(true);
    expect(final.travelledMeters).toBeCloseTo(sim!.routeLengthMeters, 6);
    expect(final.position.lat).toBeCloseTo(B.lat, 6);
    expect(final.position.lon).toBeCloseTo(B.lon, 6);
    expect(computeNavigationState(turningRoute, final.position).arrived).toBe(true);

    // Une fois arrivé, l'état reste figé à destination.
    const frozen = sim!.advance(1000);
    expect(frozen.arrived).toBe(true);
    expect(frozen.travelledMeters).toBe(final.travelledMeters);
    expect(frozen.position).toEqual(final.position);
    expect(sim!.advance(0).travelledMeters).toBe(final.travelledMeters);
  });

  it('adapte la vitesse au profil et respecte les limitations des étapes', () => {
    // Voiture limitée à 90 km/h sur un long tronçon : atteint la limite sans la dépasser.
    const fastRoute: RouteOption = {
      id: 'rapide',
      profile: 'car',
      distanceMeters: 5000,
      durationSeconds: 200,
      geometry: [A, { lat: A.lat + 0.03, lon: A.lon }],
      steps: [{ ...step0, geometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 90 }],
    };
    const carSim = createNavigationSimulation(fastRoute, { timeScale: 10 })!;
    let carMaxSpeed = 0;
    for (let i = 0; i < 100 && !carSim.done; i += 1) {
      const next = carSim.advance(200);
      carMaxSpeed = Math.max(carMaxSpeed, next.speedMetersPerSecond);
    }
    expect(carMaxSpeed).toBeGreaterThan(85 / 3.6);
    expect(carMaxSpeed).toBeLessThanOrEqual(90 / 3.6 + 0.01);

    // Vélo et piéton : allure typique du profil, jamais celle d'une voiture.
    const bikeSim = createNavigationSimulation(
      { ...turningRoute, profile: 'bicycle', steps: [] },
      { timeScale: 10 },
    )!;
    let bikeMaxSpeed = 0;
    for (let i = 0; i < 80 && !bikeSim.done; i += 1) {
      bikeMaxSpeed = Math.max(bikeMaxSpeed, bikeSim.advance(200).speedMetersPerSecond);
    }
    expect(bikeMaxSpeed).toBeGreaterThan(12 / 3.6);
    expect(bikeMaxSpeed).toBeLessThanOrEqual(30 / 3.6 + 0.01);

    const walkSim = createNavigationSimulation(
      { ...turningRoute, profile: 'pedestrian', steps: [] },
      { timeScale: 10 },
    )!;
    let walkMaxSpeed = 0;
    for (let i = 0; i < 80 && !walkSim.done; i += 1) {
      walkMaxSpeed = Math.max(walkMaxSpeed, walkSim.advance(200).speedMetersPerSecond);
    }
    expect(walkMaxSpeed).toBeGreaterThan(3 / 3.6);
    expect(walkMaxSpeed).toBeLessThanOrEqual(5 / 3.6 + 0.01);
  });

  it('simule en temps réel (×1) par défaut et borne le multiplicateur entre ×1 et ×10', () => {
    expect(DEFAULT_SIMULATION_TIME_SCALE).toBe(1);
    expect(SIMULATION_TIME_SCALE_OPTIONS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(normalizeSimulationTimeScale(undefined)).toBe(1);
    expect(normalizeSimulationTimeScale(0)).toBe(1);
    expect(normalizeSimulationTimeScale(4.4)).toBe(4);
    expect(normalizeSimulationTimeScale(10)).toBe(10);
    expect(normalizeSimulationTimeScale(42)).toBe(MAX_SIMULATION_TIME_SCALE);

    const sim = createNavigationSimulation(turningRoute)!;
    expect(sim.timeScale).toBe(1);

    // À ×1, une seconde réelle correspond à une seconde simulée : l'accélération
    // de 2,5 m/s² porte la vitesse à ~2,5 m/s après une seconde.
    const afterOneSecond = sim.advance(1000);
    expect(afterOneSecond.speedMetersPerSecond).toBeCloseTo(2.5, 1);
    expect(afterOneSecond.travelledMeters).toBeGreaterThan(0);

    let elapsedMs = 1000;
    while (!sim.done && elapsedMs < 180_000) {
      sim.advance(200);
      elapsedMs += 200;
    }
    expect(sim.done).toBe(true);
    const elapsedSeconds = elapsedMs / 1000;
    expect(elapsedSeconds).toBeGreaterThanOrEqual(sim.estimatedDurationSeconds * 0.9);
    expect(elapsedSeconds).toBeLessThanOrEqual(sim.estimatedDurationSeconds * 1.2);

    const bounded = createNavigationSimulation(turningRoute)!;
    expect(bounded.setTimeScale(2)).toBe(2);
    expect(bounded.timeScale).toBe(2);
    expect(bounded.setTimeScale(4)).toBe(4);
    expect(bounded.setTimeScale(10)).toBe(10);
    expect(bounded.setTimeScale(99)).toBe(MAX_SIMULATION_TIME_SCALE);
    expect(bounded.setTimeScale(0)).toBe(1);
    expect(createNavigationSimulation(turningRoute, { timeScale: 50 })!.timeScale).toBe(10);
  });

  it('applique immédiatement un changement de vitesse de simulation en cours de trajet', () => {
    const fastRoute: RouteOption = {
      id: 'rapide',
      profile: 'car',
      distanceMeters: 5000,
      durationSeconds: 200,
      geometry: [A, { lat: A.lat + 0.03, lon: A.lon }],
      steps: [{ ...step0, geometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 90 }],
    };
    const realtime = createNavigationSimulation(fastRoute)!;
    const accelerated = createNavigationSimulation(fastRoute)!;
    // 10 s réelles à ×1 : la voiture atteint sa vitesse cible de 90 km/h (25 m/s).
    realtime.advance(10_000);
    accelerated.advance(10_000);
    expect(realtime.timeScale).toBe(1);
    expect(realtime.sample().speedMetersPerSecond).toBeCloseTo(90 / 3.6, 1);
    expect(accelerated.sample().speedMetersPerSecond).toBeCloseTo(90 / 3.6, 1);

    const realtimeBefore = realtime.sample().travelledMeters;
    const acceleratedBefore = accelerated.sample().travelledMeters;
    accelerated.setTimeScale(4);
    realtime.advance(200);
    accelerated.advance(200);
    const realtimeDelta = realtime.sample().travelledMeters - realtimeBefore;
    const acceleratedDelta = accelerated.sample().travelledMeters - acceleratedBefore;
    expect(acceleratedDelta / realtimeDelta).toBeCloseTo(4, 1);
    // La vitesse affichée reste la vitesse du véhicule, pas la vitesse apparente ×4.
    expect(accelerated.sample().speedMetersPerSecond).toBeCloseTo(90 / 3.6, 1);

    const beforeTen = accelerated.sample().travelledMeters;
    accelerated.setTimeScale(10);
    accelerated.advance(200);
    const tenDelta = accelerated.sample().travelledMeters - beforeTen;
    expect(tenDelta / realtimeDelta).toBeCloseTo(10, 1);
  });

  it('respecte les limitations de chaque étape (30, 50 puis 90 km/h) sans les dépasser', () => {
    const points: MapCoords[] = [
      A,
      { lat: A.lat + 0.008, lon: A.lon },
      { lat: A.lat + 0.016, lon: A.lon },
      { lat: A.lat + 0.024, lon: A.lon },
    ];
    const limits = [30, 50, 90];
    const limitedRoute: RouteOption = {
      id: 'limites',
      profile: 'car',
      distanceMeters: 2700,
      durationSeconds: 180,
      geometry: points,
      steps: limits.map((limit, index) => ({
        ...step0,
        index,
        geometryIndex: index,
        endGeometryIndex: index + 1,
        speedLimitKmh: limit,
      })),
    };
    const segmentLength = haversineDistanceMeters(points[0], points[1]);
    const sim = createNavigationSimulation(limitedRoute, { timeScale: 10 })!;
    const reached = [false, false, false];
    const maxByZone = [0, 0, 0];
    let previous = sim.sample();
    let ticks = 0;
    while (!sim.done && ticks < 600) {
      const next = sim.advance(200);
      expect(isPlausibleGpsMove(previous.position, next.position, 200)).toBe(true);
      expect(next.speedMetersPerSecond).toBeLessThanOrEqual(90 / 3.6 + 0.01);
      for (let zone = 0; zone < limits.length; zone += 1) {
        const start = zone * segmentLength;
        const end = (zone + 1) * segmentLength;
        if (next.travelledMeters > start + 160 && next.travelledMeters < end - 160) {
          reached[zone] = true;
          maxByZone[zone] = Math.max(maxByZone[zone], next.speedMetersPerSecond);
        }
      }
      previous = next;
      ticks += 1;
    }
    expect(sim.done).toBe(true);
    for (let zone = 0; zone < limits.length; zone += 1) {
      const target = limits[zone] / 3.6;
      expect(reached[zone], `zone ${limits[zone]} km/h traversée`).toBe(true);
      expect(maxByZone[zone]).toBeGreaterThan(target - 0.05);
      expect(maxByZone[zone]).toBeLessThanOrEqual(target + 0.01);
    }
  });

  it('borne l’accélération temporelle pour rester sous le seuil de plausibilité GPS', () => {
    const highway: RouteOption = {
      id: 'autoroute',
      profile: 'car',
      distanceMeters: 20_000,
      durationSeconds: 600,
      geometry: [A, { lat: A.lat + 0.1, lon: A.lon }],
      steps: [{ ...step0, geometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 300 }],
    };
    const sim = createNavigationSimulation(highway, { timeScale: 100 })!;
    // La limite moteur (130 km/h) est respectée et le facteur est plafonné à ×10.
    expect(sim.timeScale).toBe(MAX_SIMULATION_TIME_SCALE);
    expect(sim.timeScale).toBeLessThanOrEqual(
      MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND / (130 / 3.6) + 1e-6,
    );
    let previous = sim.sample();
    let maxEffective = 0;
    let maxReported = 0;
    for (let i = 0; i < 40 && !sim.done; i += 1) {
      const next = sim.advance(200);
      maxReported = Math.max(maxReported, next.speedMetersPerSecond);
      const moved = haversineDistanceMeters(previous.position, next.position);
      maxEffective = Math.max(maxEffective, moved / 0.2);
      expect(isPlausibleGpsMove(previous.position, next.position, 200)).toBe(true);
      previous = next;
    }
    expect(maxReported).toBeLessThanOrEqual(130 / 3.6 + 0.01);
    expect(maxReported).toBeGreaterThan(120 / 3.6);
    expect(maxEffective).toBeLessThanOrEqual(
      MAX_SIMULATION_EFFECTIVE_SPEED_METERS_PER_SECOND + 0.5,
    );
  });
});
