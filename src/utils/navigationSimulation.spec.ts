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
