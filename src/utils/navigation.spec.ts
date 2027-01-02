import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import type { MapCoords } from '@/types/geo';
import type { RouteStep } from '@/types/routing';
import {
  angularDistanceDegrees,
  bearingDegrees,
  buildStartInstruction,
  buildVoiceInstructionText,
  computeCumulativeDistances,
  computeNavigationState,
  createReverseProgressState,
  createVoiceAnnouncementState,
  deriveGpsSpeedMetersPerSecond,
  formatSpokenDistance,
  haversineDistanceMeters,
  isDirectionDeviatingFromRoute,
  isGpsSampleOutOfOrder,
  isGpsSampleStaleByAge,
  isOverspeeding,
  isPlausibleGpsMove,
  isRouteDrifting,
  isWrongWayHeading,
  isWrongWayHeadingOnRoute,
  normalizeBearing,
  projectOnRoute,
  projectOnRouteWithinProgress,
  normalizeRouteSpeedLimits,
  resolveCurrentSpeedLimitKmh,
  resolveDirectionCoherence,
  resolveNavigationSteps,
  resolveNavigationHeading,
  resolveRouteBearingAtSegment,
  resolveRouteBearingCandidates,
  resolveRouteBearingCandidatesNearProgress,
  resolveRouteBearingNearSegment,
  sanitizeGpsAccuracyMeters,
  sanitizeGpsSpeedMetersPerSecond,
  selectVoiceAnnouncement,
  stripDistancePrefix,
  updateReverseProgress,
  type NavigationState,
  type VoiceAnnouncementState,
} from './navigation';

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
};

const route = {
  geometry: [A, B, C],
  distanceMeters: 1338,
  durationSeconds: 150,
  steps: [step0, step1],
};

const AB = haversineDistanceMeters(A, B);
const BC = haversineDistanceMeters(B, C);
const ABC = AB + BC;

describe('géométrie de navigation', () => {
  it('calcule les distances haversine et retourne 0 pour des entrées invalides', () => {
    expect(haversineDistanceMeters(A, A)).toBe(0);
    expect(haversineDistanceMeters(A, { lat: 45.761, lon: 4.83 })).toBeCloseTo(111.19, 0);
    expect(haversineDistanceMeters({ lat: 45.76, lon: 4.83 }, { lat: 45.76, lon: 4.831 })).toBeCloseTo(
      77.7,
      0,
    );
    expect(haversineDistanceMeters({ lat: 999, lon: 0 }, B)).toBe(0);
  });

  it('calcule un cap normalisé dans [0, 360[', () => {
    expect(bearingDegrees(A, B)).toBeCloseTo(0, 4);
    expect(bearingDegrees(B, C)).toBeCloseTo(90, 0);
    expect(bearingDegrees(B, A)).toBeCloseTo(180, 3);
    expect(bearingDegrees(C, B)).toBeCloseTo(270, 0);
    expect(bearingDegrees(A, A)).toBe(0);
    expect(normalizeBearing(-10)).toBe(350);
    expect(normalizeBearing(370)).toBe(10);
    expect(normalizeBearing(Number.NaN)).toBe(0);
  });

  it('calcule les distances cumulées le long de la polyligne', () => {
    const cumulative = computeCumulativeDistances([A, B, C]);
    expect(cumulative).toHaveLength(3);
    expect(cumulative[0]).toBe(0);
    expect(cumulative[1]).toBeCloseTo(AB, 2);
    expect(cumulative[2]).toBeCloseTo(ABC, 2);
    expect(computeCumulativeDistances([])).toEqual([]);
  });

  it('projette un point sur le segment le plus proche', () => {
    const mid = { lat: A.lat + (B.lat - A.lat) * 0.5, lon: A.lon };
    const projection = projectOnRoute(mid, [A, B, C]);
    expect(projection).not.toBeNull();
    expect(projection!.distanceMeters).toBeLessThan(0.01);
    expect(projection!.progressMeters).toBeCloseTo(AB / 2, 1);
    expect(projection!.geometryIndex).toBe(1);
    expect(projection!.point.lat).toBeCloseTo(mid.lat, 6);
    expect(projection!.point.lon).toBeCloseTo(A.lon, 6);

    const eastOffset = projectOnRoute({ lat: mid.lat, lon: A.lon + 0.0001 }, [A, B, C]);
    expect(eastOffset!.distanceMeters).toBeGreaterThan(5);
    expect(eastOffset!.distanceMeters).toBeLessThan(12);

    const beyondEnd = projectOnRoute({ lat: C.lat, lon: C.lon + 0.001 }, [A, B, C]);
    expect(beyondEnd!.progressMeters).toBeCloseTo(ABC, 1);
    expect(beyondEnd!.distanceMeters).toBeGreaterThan(50);
  });

  it('gère les géométries et points invalides sans exception', () => {
    expect(projectOnRoute(A, [])).toBeNull();
    expect(projectOnRoute({ lat: 999, lon: 0 }, [A, B])).toBeNull();
    const single = projectOnRoute(A, [A]);
    expect(single).toMatchObject({ distanceMeters: 0, progressMeters: 0, geometryIndex: 0 });
  });
});

describe('progression et repli des étapes', () => {
  it('normalise les étapes, trie par indice géométrique et synthétise une étape de repli', () => {
    const resolved = resolveNavigationSteps({
      ...route,
      steps: [
        { ...step1, geometryIndex: 2, endGeometryIndex: 9 },
        { ...step0, index: 7 },
        { ...step0, instruction: '   ' },
      ],
    });
    expect(resolved).toHaveLength(2);
    expect(resolved[0].instruction).toBe(step0.instruction);
    expect(resolved[0].index).toBe(0);
    expect(resolved[1].instruction).toBe(step1.instruction);
    expect(resolved[1].index).toBe(1);
    expect(resolved[1].geometryIndex).toBe(2);
    expect(resolved[1].endGeometryIndex).toBe(2);

    const fallback = resolveNavigationSteps({ ...route, steps: [] });
    expect(fallback).toHaveLength(1);
    expect(fallback[0]).toMatchObject({
      index: 0,
      instruction: fr.navigation.fallbackInstruction,
      geometryIndex: 0,
      endGeometryIndex: 2,
      distanceMeters: 1338,
      durationSeconds: 150,
      lanes: [],
    });
  });

  it('calcule la progression, l’étape courante/suivante et la durée restante', () => {
    const start = computeNavigationState(route, A);
    expect(start.hasFix).toBe(true);
    expect(start.progressMeters).toBeCloseTo(0, 1);
    expect(start.remainingMeters).toBeCloseTo(ABC, 1);
    expect(start.progressRatio).toBeCloseTo(0, 3);
    expect(start.currentStepIndex).toBe(0);
    expect(start.currentStep?.instruction).toBe(step0.instruction);
    expect(start.nextStep?.instruction).toBe(step1.instruction);
    expect(start.distanceToNextStepMeters).toBeCloseTo(AB, 1);
    expect(start.remainingDurationSeconds).toBe(150);
    expect(start.offRoute).toBe(false);
    expect(start.arrived).toBe(false);

    const midFirst = computeNavigationState(route, {
      lat: (A.lat + B.lat) / 2,
      lon: A.lon,
    });
    expect(midFirst.remainingDurationSeconds).toBeGreaterThanOrEqual(119);
    expect(midFirst.remainingDurationSeconds).toBeLessThanOrEqual(121);
    expect(midFirst.currentStepIndex).toBe(0);
    expect(midFirst.distanceToNextStepMeters).toBeCloseTo(AB / 2, 0);

    const atCorner = computeNavigationState(route, B);
    expect(atCorner.currentStepIndex).toBe(1);
    expect(atCorner.currentStep?.instruction).toBe(step1.instruction);
    expect(atCorner.nextStep).toBeNull();
    expect(atCorner.distanceToNextStepMeters).toBe(0);
    expect(atCorner.remainingMeters).toBeCloseTo(BC, 0);
    expect(atCorner.remainingDurationSeconds).toBe(90);
    expect(atCorner.progressRatio).toBeGreaterThan(0.38);
    expect(atCorner.progressRatio).toBeLessThan(0.45);
  });

  it('détecte la sortie d’itinéraire, l’arrivée et les données invalides', () => {
    const off = computeNavigationState(route, { lat: 45.76, lon: 4.85 });
    expect(off.offRoute).toBe(true);
    expect(off.arrived).toBe(false);
    expect(off.distanceFromRouteMeters).toBeGreaterThan(45);

    const almostThere = computeNavigationState(route, C);
    expect(almostThere.arrived).toBe(true);
    expect(almostThere.remainingMeters).toBeLessThanOrEqual(25);

    const invalid = computeNavigationState(route, { lat: Number.NaN, lon: 4.83 });
    expect(invalid.hasFix).toBe(false);
    expect(invalid.steps).toHaveLength(2);
    expect(invalid.arrived).toBe(false);
    expect(invalid.offRoute).toBe(false);

    const emptyGeometry = computeNavigationState(
      { ...route, geometry: [], steps: [] },
      A,
    );
    expect(emptyGeometry.hasFix).toBe(true);
    expect(emptyGeometry.offRoute).toBe(false);
    expect(emptyGeometry.arrived).toBe(false);
    expect(emptyGeometry.nextStep).toBeNull();
  });

  it('normalise et conserve la limitation de vitesse des étapes', () => {
    const resolved = resolveNavigationSteps({
      ...route,
      steps: [
        { ...step0, speedLimitKmh: 50 },
        { ...step1, speedLimitKmh: 400 },
      ],
    });
    expect(resolved.map(step => step.speedLimitKmh)).toEqual([50, null]);

    const fallback = resolveNavigationSteps({ ...route, steps: [] });
    expect(fallback[0].speedLimitKmh).toBeNull();
  });

  it('déclare l’arrivée par dépassement dans le corridor prolongeant le dernier segment', () => {
    const pastC = { lat: C.lat, lon: C.lon + 0.001 };
    const overshot = computeNavigationState(route, pastC);
    expect(overshot.arrived).toBe(true);
    expect(overshot.offRoute).toBe(false);
    expect(overshot.remainingMeters).toBe(0);
    expect(overshot.progressMeters).toBeCloseTo(ABC, 1);
    expect(overshot.progressRatio).toBe(1);
    expect(overshot.remainingDurationSeconds).toBe(0);
    expect(overshot.currentStepIndex).toBe(1);

    // Dépassement au-delà de la tolérance (1 km) : plus considéré comme arrivé.
    const farPast = computeNavigationState(route, { lat: C.lat, lon: C.lon + 0.02 });
    expect(farPast.arrived).toBe(false);
    expect(farPast.offRoute).toBe(true);

    // Décalage latéral important : pas dans le corridor.
    const lateral = computeNavigationState(route, { lat: C.lat + 0.001, lon: C.lon + 0.001 });
    expect(lateral.arrived).toBe(false);

    const nearLateral = computeNavigationState(route, { lat: C.lat + 0.0002, lon: C.lon + 0.001 });
    expect(nearLateral.arrived).toBe(true);

    // Tolérance de dépassement configurable.
    const shortCorridor = computeNavigationState(route, pastC, { arrivalOvershootMeters: 30 });
    expect(shortCorridor.arrived).toBe(false);

    // À l'arrêt à ~78 m avant la destination, le comportement normal reste inchangé.
    const beforeEnd = computeNavigationState(route, { lat: C.lat, lon: C.lon - 0.001 });
    expect(beforeEnd.arrived).toBe(false);
    expect(beforeEnd.offRoute).toBe(false);
    expect(beforeEnd.remainingMeters).toBeGreaterThan(0);
  });

  it('applique un seuil d’arrivée configurable', () => {
    const position = { lat: A.lat + 0.0002, lon: A.lon };
    const strict = computeNavigationState(
      { ...route, geometry: [A], distanceMeters: 30, steps: [] },
      position,
      { arrivalThresholdMeters: 5 },
    );
    expect(strict.remainingMeters).toBe(30);
    expect(strict.arrived).toBe(false);

    const nearEnd = computeNavigationState(
      { ...route, geometry: [A, { lat: A.lat + 0.0002, lon: A.lon }], distanceMeters: 30, steps: [] },
      position,
      { arrivalThresholdMeters: 5 },
    );
    expect(nearEnd.arrived).toBe(true);
  });
});

describe('filtrage GPS et vitesse', () => {
  it('détecte la survitesse avec une tolérance de 5 km/h', () => {
    expect(isOverspeeding(10, 50)).toBe(false);
    expect(isOverspeeding(50 / 3.6, 50)).toBe(false);
    // 55 km/h pile : dans la tolérance.
    expect(isOverspeeding(55 / 3.6, 50)).toBe(false);
    // 55,1 km/h : au-delà de la tolérance.
    expect(isOverspeeding(55.1 / 3.6, 50)).toBe(true);
    expect(isOverspeeding(25, null)).toBe(false);
    expect(isOverspeeding(null, 50)).toBe(false);
    expect(isOverspeeding(Number.NaN, 50)).toBe(false);
    expect(isOverspeeding(-5, 50)).toBe(false);
    expect(isOverspeeding(25, 500)).toBe(false);
    // Tolérance personnalisée.
    expect(isOverspeeding(20, 50, 25)).toBe(false);
    expect(isOverspeeding(20, 50, 10)).toBe(true);
  });

  it('nettoie les vitesses et précisions GPS invalides ou extrêmes', () => {
    expect(sanitizeGpsSpeedMetersPerSecond(12.5)).toBe(12.5);
    expect(sanitizeGpsSpeedMetersPerSecond(0)).toBe(0);
    expect(sanitizeGpsSpeedMetersPerSecond(-1)).toBeNull();
    expect(sanitizeGpsSpeedMetersPerSecond(500)).toBe(500);
    expect(sanitizeGpsSpeedMetersPerSecond(501)).toBeNull();
    expect(sanitizeGpsSpeedMetersPerSecond(Number.NaN)).toBeNull();
    expect(sanitizeGpsSpeedMetersPerSecond(Number.POSITIVE_INFINITY)).toBeNull();
    expect(sanitizeGpsSpeedMetersPerSecond('12')).toBeNull();

    expect(sanitizeGpsAccuracyMeters(5)).toBe(5);
    expect(sanitizeGpsAccuracyMeters(0)).toBe(0);
    expect(sanitizeGpsAccuracyMeters(-1)).toBeNull();
    expect(sanitizeGpsAccuracyMeters(Number.NaN)).toBeNull();
    expect(sanitizeGpsAccuracyMeters(null)).toBeNull();
  });

  it('rejette les relevés GPS trop anciens, hors ordre ou physiquement impossibles', () => {
    const epoch = 1_700_000_000_000;
    expect(isGpsSampleStaleByAge(epoch - 16_000, epoch)).toBe(true);
    expect(isGpsSampleStaleByAge(epoch - 15_000, epoch)).toBe(false);
    expect(isGpsSampleStaleByAge(epoch - 1000, epoch)).toBe(false);
    // Horodatages non epoch (tests, horloges relatives) : âge absolu non évaluable.
    expect(isGpsSampleStaleByAge(1, epoch)).toBe(false);
    expect(isGpsSampleStaleByAge(null, epoch)).toBe(false);

    expect(isGpsSampleOutOfOrder(2000, 1000)).toBe(true);
    expect(isGpsSampleOutOfOrder(2000, 2000)).toBe(false);
    expect(isGpsSampleOutOfOrder(2000, 3000)).toBe(false);
    expect(isGpsSampleOutOfOrder(null, 1000)).toBe(false);
    expect(isGpsSampleOutOfOrder(2000, null)).toBe(false);

    // 1000 km/h ≈ 278 m/s : accepté.
    const fast = { lat: A.lat + 278 / 111_320, lon: A.lon };
    expect(isPlausibleGpsMove(A, fast, 1000)).toBe(true);
    // Saut de ~2,2 km en 1 s : rejeté.
    const teleport = { lat: A.lat + 0.02, lon: A.lon };
    expect(isPlausibleGpsMove(A, teleport, 1000)).toBe(false);
    // Même saut avec 5 s écoulées (~445 m/s) : plausible.
    expect(isPlausibleGpsMove(A, teleport, 5000)).toBe(true);
    // Sans intervalle fiable, on ne conclut pas à une téléportation.
    expect(isPlausibleGpsMove(A, teleport, 0)).toBe(true);
    expect(isPlausibleGpsMove(A, teleport, null)).toBe(true);
  });

  it('dérive la vitesse du déplacement uniquement avec un intervalle exploitable', () => {
    expect(deriveGpsSpeedMetersPerSecond(100, 1000)).toBeCloseTo(100, 5);
    expect(deriveGpsSpeedMetersPerSecond(100, 49)).toBeNull();
    expect(deriveGpsSpeedMetersPerSecond(100, null)).toBeNull();
    expect(deriveGpsSpeedMetersPerSecond(0, 1000)).toBeNull();
    expect(deriveGpsSpeedMetersPerSecond(-10, 1000)).toBeNull();
    // Au-delà de la vitesse maximale plausible : ignorée.
    expect(deriveGpsSpeedMetersPerSecond(2000, 1000)).toBeNull();
  });
});

describe('annonces vocales', () => {
  function nav(overrides: Partial<NavigationState> = {}): NavigationState {
    return {
      hasFix: true,
      position: A,
      progressMeters: 0,
      remainingMeters: 1000,
      remainingDurationSeconds: 60,
      progressRatio: 0,
      distanceFromRouteMeters: 0,
      snappedPoint: A,
      segmentIndex: 0,
      steps: [step0, step1],
      currentStepIndex: 0,
      currentStep: step0,
      nextStep: step1,
      distanceToNextStepMeters: 600,
      routeBearingDegrees: null,
      offRoute: false,
      arrived: false,
      routeLengthMeters: 1000,
      ...overrides,
    };
  }

  it('nettoie les préfixes de distance et formate les distances parlées', () => {
    expect(stripDistancePrefix('Dans 200 mètres, tournez à droite')).toBe('tournez à droite');
    expect(stripDistancePrefix('Dans 1,5 kilomètres, puis tournez')).toBe('tournez');
    expect(stripDistancePrefix('Puis tournez à gauche')).toBe('tournez à gauche');
    expect(formatSpokenDistance(0)).toBe('10');
    expect(formatSpokenDistance(4)).toBe('10');
    expect(formatSpokenDistance(47)).toBe('50');
    expect(formatSpokenDistance(123)).toBe('100');
    expect(formatSpokenDistance(500)).toBe('500');
    expect(buildVoiceInstructionText(step1, 'far', 500)).toBe(
      'Dans 500 mètres, tournez à droite dans Rue X',
    );
    expect(buildVoiceInstructionText(step1, 'near', 200)).toBe(
      'Dans 200 mètres, tournez à droite dans Rue X',
    );
    expect(buildVoiceInstructionText(step1, 'now', 30)).toBe('Tournez à droite dans Rue X');
    expect(buildStartInstruction(route)).toBe(step0.verbalInstruction);
  });

  it('annonce le départ puis les seuils 500/200/50 m sans répétition', () => {
    let state = createVoiceAnnouncementState();
    const start = selectVoiceAnnouncement(nav(), state);
    expect(start.announcement).toMatchObject({ kind: 'start', stepIndex: 0 });
    state = start.state;
    expect(state.started).toBe(true);

    const far = selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 500 }), state);
    expect(far.announcement).toMatchObject({
      kind: 'far',
      stepIndex: 1,
      text: 'Dans 500 mètres, tournez à droite dans Rue X',
    });
    state = far.state;
    expect(selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 480 }), state).announcement).toBeNull();

    const near = selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 200 }), state);
    expect(near.announcement).toMatchObject({ kind: 'near', text: 'Dans 200 mètres, tournez à droite dans Rue X' });
    state = near.state;
    expect(selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 150 }), state).announcement).toBeNull();

    const now = selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 50 }), state);
    expect(now.announcement).toMatchObject({ kind: 'now', text: 'Tournez à droite dans Rue X' });
    state = now.state;
    expect(selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 10 }), state).announcement).toBeNull();
    expect(selectVoiceAnnouncement(nav({ distanceToNextStepMeters: 600 }), state).announcement).toBeNull();
  });

  it('réinitialise le palier pour une nouvelle manœuvre et ignore les étapes sans manœuvre', () => {
    const state = { started: true, lastStepIndex: 1, lastKindRank: 3, arrivalAnnounced: false };
    const nextStep: RouteStep = {
      ...step1,
      index: 2,
      instruction: 'Tournez à gauche',
      verbalInstruction: 'Tournez à gauche',
    };
    const newStep = selectVoiceAnnouncement(
      nav({ nextStep, distanceToNextStepMeters: 180 }),
      state,
    );
    expect(newStep.announcement).toMatchObject({
      kind: 'near',
      stepIndex: 2,
      text: 'Dans 200 mètres, tournez à gauche',
    });

    const destinationStep: RouteStep = { ...step1, index: 2, maneuverType: 4 };
    expect(
      selectVoiceAnnouncement(nav({ nextStep: destinationStep, distanceToNextStepMeters: 20 }), state)
        .announcement,
    ).toBeNull();
  });

  it('annonce l’arrivée une seule fois', () => {
    let state: VoiceAnnouncementState = {
      started: true,
      lastStepIndex: 1,
      lastKindRank: 2,
      arrivalAnnounced: false,
    };
    const arrived = selectVoiceAnnouncement(
      nav({ arrived: true, nextStep: null, distanceToNextStepMeters: 0 }),
      state,
    );
    expect(arrived.announcement).toMatchObject({
      kind: 'arrival',
      text: fr.navigation.voice.arrival,
    });
    state = arrived.state;
    expect(state.arrivalAnnounced).toBe(true);
    expect(
      selectVoiceAnnouncement(nav({ arrived: true, nextStep: null }), state).announcement,
    ).toBeNull();
  });
});

describe('résolution du cap de navigation', () => {
  const A: MapCoords = { lat: 45.76, lon: 4.83 };
  const B: MapCoords = { lat: 45.765, lon: 4.83 }; // ~556 m au nord de A

  it('utilise le cap GPS quand il est fini et ≥ 0', () => {
    expect(resolveNavigationHeading(35, null, A, null)).toBe(35);
    expect(resolveNavigationHeading(0, null, A, null)).toBe(0);
    expect(resolveNavigationHeading(359, null, A, 10)).toBe(359);
  });

  it('rejette un cap GPS invalide ou négatif et conserve le dernier connu', () => {
    expect(resolveNavigationHeading(null, null, A, 10)).toBe(10);
    expect(resolveNavigationHeading(-1, null, A, 10)).toBe(10);
    expect(resolveNavigationHeading(Number.NaN, null, A, 10)).toBe(10);
    expect(resolveNavigationHeading(undefined, null, A, 10)).toBe(10);
  });

  it('dérive le cap du mouvement quand le GPS n’en fournit pas et que le déplacement est significatif', () => {
    // A → B est vers le nord (cap ≈ 0°).
    expect(resolveNavigationHeading(null, A, B, 10)).toBeCloseTo(0, 1);
    // B → A est vers le sud (cap ≈ 180°).
    expect(resolveNavigationHeading(null, B, A, 10)).toBeCloseTo(180, 1);
  });

  it('conserve le dernier cap connu quand le déplacement est insuffisant', () => {
    expect(resolveNavigationHeading(null, A, A, 42)).toBe(42);
    expect(resolveNavigationHeading(null, null, A, 42)).toBe(42);
  });

  it('ne réinitialise jamais le cap à 0°', () => {
    expect(resolveNavigationHeading(null, A, A, null)).toBeNull();
    expect(resolveNavigationHeading(null, null, A, null)).toBeNull();
  });
});

describe('détection du sens inverse par rapport à l’itinéraire', () => {
  it('expose le cap du segment courant dans NavigationState', () => {
    const onFirstSegment = computeNavigationState(route, { lat: (A.lat + B.lat) / 2, lon: A.lon });
    expect(onFirstSegment.segmentIndex).toBe(0);
    expect(onFirstSegment.routeBearingDegrees).toBeCloseTo(0, 1);

    const onSecondSegment = computeNavigationState(route, {
      lat: B.lat + 0.0001,
      lon: B.lon + 0.003,
    });
    expect(onSecondSegment.segmentIndex).toBe(1);
    expect(onSecondSegment.routeBearingDegrees).toBeCloseTo(90, 1);

    const invalid = computeNavigationState(route, { lat: Number.NaN, lon: A.lon });
    expect(invalid.routeBearingDegrees).toBeNull();
  });

  it('résout le cap d’un segment et rejette les segments invalides ou dégénérés', () => {
    expect(resolveRouteBearingAtSegment([A, B, C], 0)).toBeCloseTo(0, 1);
    expect(resolveRouteBearingAtSegment([A, B, C], 1)).toBeCloseTo(90, 1);
    expect(resolveRouteBearingAtSegment([A, B, C], -1)).toBeNull();
    expect(resolveRouteBearingAtSegment([A, B, C], 2)).toBeNull();
    expect(resolveRouteBearingAtSegment([A, B, C], Number.NaN)).toBeNull();
    expect(resolveRouteBearingAtSegment([A, A], 0)).toBeNull();
    expect(resolveRouteBearingAtSegment([A, { lat: Number.NaN, lon: A.lon }], 0)).toBeNull();
    expect(resolveRouteBearingAtSegment([A], 0)).toBeNull();
  });

  it('compare le cap utilisateur à la direction de l’itinéraire', () => {
    expect(angularDistanceDegrees(10, 350)).toBeCloseTo(20, 5);
    expect(angularDistanceDegrees(0, 180)).toBeCloseTo(180, 5);
    expect(angularDistanceDegrees(Number.NaN, 0)).toBeNaN();

    // Même sens, virage à angle droit ou écart modéré : pas de contre-sens.
    expect(isWrongWayHeading(0, 0, 10)).toBe(false);
    expect(isWrongWayHeading(0, 30, 10)).toBe(false);
    expect(isWrongWayHeading(0, 90, 10)).toBe(false);
    expect(isWrongWayHeading(0, 134, 10)).toBe(false);
    // Demi-tour ou sens inverse franc : contre-sens confirmé.
    expect(isWrongWayHeading(0, 135, 10)).toBe(true);
    expect(isWrongWayHeading(0, 180, 10)).toBe(true);
    expect(isWrongWayHeading(170, 350, 10)).toBe(true);
    expect(isWrongWayHeading(270, 90, 10)).toBe(true);
  });

  it('ignore un cap opposé sans vitesse exploitable ou avec des données manquantes', () => {
    expect(isWrongWayHeading(0, 180, 0)).toBe(false);
    expect(isWrongWayHeading(0, 180, 1.99)).toBe(false);
    expect(isWrongWayHeading(0, 180, 2)).toBe(true);
    expect(isWrongWayHeading(0, 180, null)).toBe(false);
    expect(isWrongWayHeading(0, null, 10)).toBe(false);
    expect(isWrongWayHeading(null, 180, 10)).toBe(false);
    expect(isWrongWayHeading(Number.NaN, 180, 10)).toBe(false);
    expect(isWrongWayHeading(0, Number.NaN, 10)).toBe(false);
    expect(isWrongWayHeading(0, 180, Number.NaN)).toBe(false);
  });

  it('accepte des seuils d’angle et de vitesse configurables', () => {
    expect(isWrongWayHeading(0, 150, 10, { angleThresholdDegrees: 160 })).toBe(false);
    expect(isWrongWayHeading(0, 150, 10, { angleThresholdDegrees: 140 })).toBe(true);
    expect(isWrongWayHeading(0, 180, 9, { minSpeedMetersPerSecond: 10 })).toBe(false);
    expect(isWrongWayHeading(0, 180, 10, { minSpeedMetersPerSecond: 10 })).toBe(true);
  });
});

describe('cohérence entre cap utilisateur et direction de l’itinéraire', () => {
  it('signale une cohérence inconnue sans cap valide ou sans position sur la route', () => {
    for (const input of [
      {},
      { headingDegrees: null, routeBearingDegrees: 0 },
      { headingDegrees: 20, routeBearingDegrees: null },
      { headingDegrees: Number.NaN, routeBearingDegrees: 0 },
      { headingDegrees: 20, routeBearingDegrees: Number.POSITIVE_INFINITY },
    ]) {
      expect(resolveDirectionCoherence(input)).toEqual({
        status: 'unknown',
        angleDegrees: null,
        userArrowDegrees: null,
        routeArrowDegrees: null,
      });
    }
  });

  it('qualifie et oriente les flèches alignée, décalée puis à contresens', () => {
    expect(
      resolveDirectionCoherence({
        headingDegrees: 20,
        routeBearingDegrees: 0,
        mapBearingDegrees: 0,
        speedMetersPerSecond: 10,
      }),
    ).toEqual({
      status: 'aligned',
      angleDegrees: 20,
      userArrowDegrees: 20,
      routeArrowDegrees: 0,
    });

    const deviating = resolveDirectionCoherence({
      headingDegrees: 90,
      routeBearingDegrees: 0,
      speedMetersPerSecond: 10,
    });
    expect(deviating.status).toBe('deviating');
    expect(deviating.angleDegrees).toBeCloseTo(90, 5);

    const wrongWay = resolveDirectionCoherence({
      headingDegrees: 180,
      routeBearingDegrees: 0,
      speedMetersPerSecond: 10,
    });
    expect(wrongWay.status).toBe('wrong-way');
    expect(wrongWay.angleDegrees).toBeCloseTo(180, 5);

    // À l'arrêt, le cap n'est pas fiable : jamais signalé à contresens.
    expect(
      resolveDirectionCoherence({
        headingDegrees: 180,
        routeBearingDegrees: 0,
        speedMetersPerSecond: 1,
      }).status,
    ).toBe('deviating');
    expect(
      resolveDirectionCoherence({
        headingDegrees: 180,
        routeBearingDegrees: 0,
        speedMetersPerSecond: null,
      }).status,
    ).toBe('deviating');
  });

  it('oriente les flèches dans le repère de la carte et applique les seuils configurables', () => {
    const rotated = resolveDirectionCoherence({
      headingDegrees: 100,
      routeBearingDegrees: 80,
      mapBearingDegrees: 90,
      speedMetersPerSecond: 10,
    });
    expect(rotated).toMatchObject({
      status: 'aligned',
      userArrowDegrees: 10,
      routeArrowDegrees: 350,
    });
    expect(rotated.angleDegrees).toBeCloseTo(20, 5);

    // Bearing carte non fini : repli sur le nord, orientation absolue.
    expect(
      resolveDirectionCoherence({
        headingDegrees: 190,
        routeBearingDegrees: 10,
        mapBearingDegrees: Number.NaN,
        speedMetersPerSecond: 10,
      }),
    ).toMatchObject({
      status: 'wrong-way',
      userArrowDegrees: 190,
      routeArrowDegrees: 10,
    });

    expect(
      resolveDirectionCoherence(
        { headingDegrees: 60, routeBearingDegrees: 0, speedMetersPerSecond: 10 },
        { alignedMaxDegrees: 30 },
      ).status,
    ).toBe('deviating');
    expect(
      resolveDirectionCoherence(
        { headingDegrees: 120, routeBearingDegrees: 0, speedMetersPerSecond: 10 },
        { wrongWayMinDegrees: 110 },
      ).status,
    ).toBe('wrong-way');
  });
});

describe('détection des écarts de direction, dérive latérale et recul lent', () => {
  it('tolère un virage ou une épingle près du sommet et détecte le contresens loin du virage', () => {
    // Aller-retour : A → B (nord), puis B → A (sud).
    const uTurnGeometry: MapCoords[] = [A, B, A];
    const cumulative = computeCumulativeDistances(uTurnGeometry);
    const nearCorner = cumulative[1] - 10;
    expect(
      resolveRouteBearingCandidatesNearProgress(uTurnGeometry, cumulative, 0, nearCorner),
    ).toEqual([expect.closeTo(0, 1), expect.closeTo(180, 1)]);
    // Cap sud aligné sur le segment suivant proche du sommet : toléré.
    expect(
      isWrongWayHeadingOnRoute(
        0,
        resolveRouteBearingCandidatesNearProgress(uTurnGeometry, cumulative, 0, nearCorner),
        180,
        10,
      ),
    ).toBe(false);
    // Loin du sommet, le segment suivant n'est plus toléré : contresens confirmé.
    const farFromCorner = 100;
    const farCandidates = resolveRouteBearingCandidatesNearProgress(
      uTurnGeometry,
      cumulative,
      0,
      farFromCorner,
    );
    expect(farCandidates).toEqual([expect.closeTo(0, 1)]);
    expect(isWrongWayHeadingOnRoute(0, farCandidates, 180, 10)).toBe(true);

    // Variante par index seul (sans distance) : précédent et suivant inclus.
    expect(resolveRouteBearingCandidates([A, B, { lat: B.lat, lon: B.lon + 0.001 }], 0)).toEqual([
      expect.closeTo(0, 1),
      expect.closeTo(90, 0),
    ]);
  });

  it('qualifie une déviation intermédiaire et respecte seuils, vitesse et segments proches', () => {
    expect(isDirectionDeviatingFromRoute(0, 90, 10)).toBe(true);
    expect(isDirectionDeviatingFromRoute(0, 134, 10)).toBe(true);
    expect(isDirectionDeviatingFromRoute(0, 60, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute(0, 61, 10)).toBe(true);
    expect(isDirectionDeviatingFromRoute([0, 90], 90, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute([0, 180], 180, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute([0, 90], 70, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute(0, 90, 1.99)).toBe(false);
    expect(isDirectionDeviatingFromRoute(0, 90, 2)).toBe(true);
    expect(isDirectionDeviatingFromRoute([], 90, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute(null, 90, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute(0, null, 10)).toBe(false);
    expect(isDirectionDeviatingFromRoute(0, Number.NaN, 10)).toBe(false);
    expect(
      isDirectionDeviatingFromRoute(0, 90, 10, { angleThresholdDegrees: 100 }),
    ).toBe(false);
    expect(
      isDirectionDeviatingFromRoute(0, 120, 10, { angleThresholdDegrees: 100 }),
    ).toBe(true);
  });

  it('détecte une dérive latérale dans le corridor élargi à vitesse exploitable', () => {
    expect(isRouteDrifting(24.9, 10)).toBe(false);
    expect(isRouteDrifting(25, 10)).toBe(true);
    expect(isRouteDrifting(44, 10)).toBe(true);
    expect(isRouteDrifting(45, 10)).toBe(true);
    expect(isRouteDrifting(45.1, 10)).toBe(false);
    expect(isRouteDrifting(30, 1.99)).toBe(false);
    expect(isRouteDrifting(30, 2)).toBe(true);
    expect(isRouteDrifting(30, null)).toBe(false);
    expect(isRouteDrifting(Number.NaN, 10)).toBe(false);
    expect(isRouteDrifting(30, 10, { thresholdMeters: 35 })).toBe(false);
    expect(
      isRouteDrifting(30, 10, { thresholdMeters: 20, offRouteThresholdMeters: 28 }),
    ).toBe(false);
  });

  it('borne la projection à une fenêtre de progression et signale une rupture de continuité', () => {
    // Boucle étroite : deux branches parallèles distantes d'environ 20 m.
    const loopA: MapCoords = { lat: 45.76, lon: 4.83 };
    const loopB: MapCoords = { lat: 45.765, lon: 4.83 };
    const loopC: MapCoords = { lat: 45.765, lon: 4.83025 };
    const loopD: MapCoords = { lat: 45.76, lon: 4.83025 };
    const loopRoute = {
      geometry: [loopA, loopB, loopC, loopD],
      distanceMeters: 1200,
      durationSeconds: 120,
      steps: [],
    };
    const shortcut = { lat: 45.763, lon: 4.83025 };
    const previousProgress = haversineDistanceMeters(loopA, { lat: 45.763, lon: 4.83 });

    // Projection globale : saute sur la branche de retour proche (avance trompeuse).
    const globalState = computeNavigationState(loopRoute, shortcut);
    expect(globalState.offRoute).toBe(false);
    expect(globalState.segmentIndex).toBe(2);
    expect(globalState.progressMeters).toBeGreaterThan(previousProgress + 300);

    // Fenêtre de continuité : reste sur la branche attendue et signale la rupture.
    const continuousState = computeNavigationState(loopRoute, shortcut, {
      previousProgressMeters: previousProgress,
      progressBackwardToleranceMeters: 100,
      progressForwardToleranceMeters: 100,
    });
    expect(continuousState.segmentIndex).toBe(0);
    expect(continuousState.progressMeters).toBeGreaterThan(previousProgress - 5);
    expect(continuousState.progressMeters).toBeLessThan(previousProgress + 5);
    expect(continuousState.distanceFromRouteMeters).toBeGreaterThan(15);
    expect(continuousState.distanceFromRouteMeters).toBeLessThan(30);
    expect(continuousState.offRoute).toBe(true);
    expect(continuousState.progressContinuityViolation).toBe(true);
    expect(continuousState.arrived).toBe(false);

    // Revenir sur la branche attendue efface la rupture.
    const backOnRoute = computeNavigationState(
      loopRoute,
      { lat: 45.763, lon: 4.83 },
      {
        previousProgressMeters: previousProgress,
        progressBackwardToleranceMeters: 100,
        progressForwardToleranceMeters: 100,
      },
    );
    expect(backOnRoute.offRoute).toBe(false);
    expect(backOnRoute.progressContinuityViolation).toBe(false);
    expect(backOnRoute.progressMeters).toBeCloseTo(previousProgress, 0);

    // Projection bornée directe : ne sort pas de la fenêtre demandée.
    const bounded = projectOnRouteWithinProgress(
      shortcut,
      loopRoute.geometry,
      previousProgress - 80,
      previousProgress + 80,
    );
    expect(bounded).not.toBeNull();
    expect(bounded!.progressMeters).toBeCloseTo(previousProgress, 0);
  });

  it('fait primer l’arrivée à destination sur la fenêtre de continuité', () => {
    const start: MapCoords = { lat: 45.76, lon: 4.83 };
    const end: MapCoords = { lat: 45.77, lon: 4.83 };
    const straightRoute = {
      geometry: [start, end],
      distanceMeters: 1200,
      durationSeconds: 90,
      steps: [],
    };
    const arrivedState = computeNavigationState(straightRoute, end, {
      previousProgressMeters: 0,
      progressForwardToleranceMeters: 100,
      arrivalThresholdMeters: 25,
    });
    expect(arrivedState.progressContinuityViolation).toBe(false);
    expect(arrivedState.offRoute).toBe(false);
    expect(arrivedState.arrived).toBe(true);
    expect(arrivedState.progressMeters).toBeGreaterThan(1000);
  });

  it('suit un recul lent uniquement après confirmations et régression suffisantes', () => {
    let state = createReverseProgressState(100);
    for (const expectedProgress of [96, 92, 88]) {
      const result = updateReverseProgress(state, {
        progressMeters: expectedProgress,
        speedMetersPerSecond: 1.5,
      });
      state = result.state;
      expect(result.confirmed).toBe(false);
    }
    const confirmed = updateReverseProgress(state, {
      progressMeters: 84,
      speedMetersPerSecond: 1.5,
    });
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.state.streak).toBe(4);
    expect(confirmed.state.anchorProgressMeters).toBe(100);

    // Vitesse trop élevée ou progression qui avance : remise à zéro.
    const fast = updateReverseProgress(confirmed.state, {
      progressMeters: 80,
      speedMetersPerSecond: 3,
    });
    expect(fast.confirmed).toBe(false);
    expect(fast.state).toEqual({
      previousProgressMeters: 80,
      anchorProgressMeters: 80,
      streak: 0,
    });
    const forward = updateReverseProgress(
      { previousProgressMeters: 80, anchorProgressMeters: 80, streak: 3 },
      { progressMeters: 82, speedMetersPerSecond: 1 },
    );
    expect(forward.confirmed).toBe(false);
    expect(forward.state.streak).toBe(0);

    // Réglages explicites : deux confirmations pour 10 m de régression.
    let custom = createReverseProgressState(100);
    custom = updateReverseProgress(
      custom,
      { progressMeters: 95, speedMetersPerSecond: 1 },
      { confirmations: 2, minRegressionMeters: 10 },
    ).state;
    const customResult = updateReverseProgress(
      custom,
      { progressMeters: 90, speedMetersPerSecond: 1 },
      { confirmations: 2, minRegressionMeters: 10 },
    );
    expect(customResult.confirmed).toBe(true);

    // Cap absent : une vitesse non finie reste considérée avec prudence si le
    // déplacement est bien décroissant ; une progression non finie est ignorée.
    const noSpeed = updateReverseProgress(confirmed.state, { progressMeters: 70 });
    expect(noSpeed.confirmed).toBe(true);
    const invalid = updateReverseProgress(confirmed.state, {
      progressMeters: Number.NaN,
      speedMetersPerSecond: 1,
    });
    expect(invalid.confirmed).toBe(false);
    expect(invalid.state).toBe(confirmed.state);
    const ineligible = updateReverseProgress(confirmed.state, {
      progressMeters: 70,
      speedMetersPerSecond: 1,
      eligible: false,
    });
    expect(ineligible.confirmed).toBe(false);
    expect(ineligible.state.streak).toBe(0);
  });

  it('retombe sur un cap voisin pour un segment dégénéré', () => {
    expect(resolveRouteBearingNearSegment([A, A, B], 0)).toBeCloseTo(0, 1);
    expect(resolveRouteBearingNearSegment([A, B, B], 1)).toBeCloseTo(0, 1);
    expect(resolveRouteBearingNearSegment([A, A, A], 0)).toBeNull();
    expect(resolveRouteBearingNearSegment([A, B], 1)).toBeNull();

    const routeWithDegenerate = {
      geometry: [A, A, B],
      distanceMeters: AB,
      durationSeconds: 60,
      steps: [],
    };
    const state = computeNavigationState(routeWithDegenerate, {
      lat: A.lat + 0.001,
      lon: A.lon,
    });
    expect(state.routeBearingDegrees).toBeCloseTo(0, 1);
    expect(state.offRoute).toBe(false);
    const allDegenerate = computeNavigationState(
      { ...routeWithDegenerate, geometry: [A, A] },
      A,
    );
    expect(allDegenerate.routeBearingDegrees).toBeNull();
  });
});

describe('limitation de vitesse par portion de route', () => {
  const A: MapCoords = { lat: 45.75, lon: 4.83 };
  const MID: MapCoords = { lat: 45.75, lon: 4.84 };
  const B: MapCoords = { lat: 45.75, lon: 4.85 };
  const route = {
    id: 'portion-limits',
    profile: 'car' as const,
    distanceMeters: 1560,
    durationSeconds: 120,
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
      { startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 70 },
    ],
  };

  it('normalise défensivement les portions (bornes, limites invalides, tri)', () => {
    expect(
      normalizeRouteSpeedLimits(
        [
          { startGeometryIndex: 5, endGeometryIndex: 9, speedLimitKmh: 90 },
          { startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 30 },
          { startGeometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: -10 },
          { startGeometryIndex: 0, endGeometryIndex: 0, speedLimitKmh: 50 },
          { startGeometryIndex: Number.NaN, endGeometryIndex: 1, speedLimitKmh: 50 },
        ],
        3,
      ),
    ).toEqual([{ startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 30 }]);
  });

  it('résout la limite du segment courant et retombe sur l’étape en cas de trou', () => {
    expect(
      resolveCurrentSpeedLimitKmh({ geometryIndex: 0, speedLimitKmh: 50 }, route.speedLimits, 0, 3),
    ).toBe(30);
    expect(
      resolveCurrentSpeedLimitKmh({ geometryIndex: 0, speedLimitKmh: 50 }, route.speedLimits, 1, 3),
    ).toBe(70);
    expect(
      resolveCurrentSpeedLimitKmh({ geometryIndex: 0, speedLimitKmh: 50 }, [], 1, 3),
    ).toBe(50);
    // Trou après une portion connue de l'étape : la dernière limite connue est conservée.
    expect(
      resolveCurrentSpeedLimitKmh({ geometryIndex: 0, speedLimitKmh: 50 }, [
        { startGeometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 30 },
      ], 1, 3),
    ).toBe(30);
  });

  it('expose la limite de la portion courante dans NavigationState', () => {
    const onFirst = computeNavigationState(route, { lat: A.lat, lon: A.lon + 0.004 });
    expect(onFirst.segmentIndex).toBe(0);
    expect(onFirst.speedLimitKmh).toBe(30);

    const onSecond = computeNavigationState(route, { lat: A.lat, lon: MID.lon + 0.004 });
    expect(onSecond.segmentIndex).toBe(1);
    expect(onSecond.speedLimitKmh).toBe(70);
  });
});
