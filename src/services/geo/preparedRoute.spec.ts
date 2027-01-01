import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapCoords } from '@/types/geo';
import type { RouteOption, RouteStep } from '@/types/routing';
import { computeNavigationState } from '@/utils/navigation';
import { createNavigationSimulation } from '@/utils/navigationSimulation';
import { JsGeoEngine, setGeoEngine, type GeoEngine, type RouteIndexHandle } from './geoEngine';
import {
  disposePreparedNavigationRoute,
  prepareNavigationRoute,
} from './preparedRoute';

const A: MapCoords = { lat: 45.75, lon: 4.83 };
const MID: MapCoords = { lat: 45.75, lon: 4.838 };
const B: MapCoords = { lat: 45.75, lon: 4.847 };

const steps: RouteStep[] = [
  {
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
  },
  {
    index: 1,
    instruction: 'Tournez à droite',
    verbalInstruction: 'Tournez à droite',
    distanceMeters: 700,
    durationSeconds: 60,
    geometryIndex: 1,
    endGeometryIndex: 2,
    streetNames: [],
    maneuverType: 2,
    roundaboutExitCount: null,
    lanes: [],
    speedLimitKmh: 50,
  },
];

function makeRoute(): RouteOption {
  return {
    id: 'primary',
    profile: 'car',
    distanceMeters: 1325,
    durationSeconds: 120,
    geometry: [A, MID, B],
    steps: steps.map(step => ({ ...step })),
    speedLimits: [
      { startGeometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 30 },
      { startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 70 },
    ],
  };
}

interface SpyEngine extends GeoEngine {
  createIndexSpy: ReturnType<typeof vi.fn>;
  disposeSpy: ReturnType<typeof vi.fn>;
}

function createSpyEngine(): SpyEngine {
  const base = new JsGeoEngine();
  const createIndexSpy = vi.fn((geometry: readonly MapCoords[]): RouteIndexHandle | null => {
    const handle = base.createRouteIndex(geometry);
    if (!handle) return null;
    return {
      get lengthMeters() {
        return handle.lengthMeters;
      },
      get disposed() {
        return handle.disposed;
      },
      project: point => handle.project(point),
      locate: distance => handle.locate(distance),
      dispose: () => handle.dispose(),
    };
  });
  const disposeSpy = vi.fn();
  return {
    kind: 'js',
    haversineMeters: base.haversineMeters.bind(base),
    bearingDegrees: base.bearingDegrees.bind(base),
    normalizeBearing: base.normalizeBearing.bind(base),
    createRouteIndex: createIndexSpy,
    createIndexSpy,
    disposeSpy,
  };
}

afterEach(() => {
  setGeoEngine(null);
});

describe('PreparedNavigationRoute (Façade + mémoïsation)', () => {
  it('mémoïse l’itinéraire préparé par référence et ne prépare qu’une fois', () => {
    const engine = createSpyEngine();
    setGeoEngine(engine);
    const route = makeRoute();

    const first = prepareNavigationRoute(route);
    const second = prepareNavigationRoute(route);
    expect(second).toBe(first);
    expect(engine.createIndexSpy).toHaveBeenCalledTimes(1);
    expect(first.routeLengthMeters).toBeGreaterThan(1300);
    expect(first.stepStartMeters).toEqual([0, first.cumulative[1]]);
    expect(first.stepEndMeters).toEqual([first.cumulative[1], first.routeLengthMeters]);
    expect(first.speedLimits).toHaveLength(2);
    expect(first.steps).toHaveLength(2);

    // Une autre référence d'itinéraire possède son propre itinéraire préparé.
    const other = { ...route, geometry: [A, B] };
    const preparedOther = prepareNavigationRoute(other);
    expect(preparedOther).not.toBe(first);
    expect(engine.createIndexSpy).toHaveBeenCalledTimes(2);

    disposePreparedNavigationRoute(other);
    disposePreparedNavigationRoute(route);
  });

  it('libère l’index et permet de reconstruire un itinéraire préparé', () => {
    const engine = createSpyEngine();
    setGeoEngine(engine);
    const route = makeRoute();

    const first = prepareNavigationRoute(route);
    expect(first.disposed).toBe(false);
    disposePreparedNavigationRoute(route);
    expect(first.disposed).toBe(true);
    // Un second appel après libération recrée l'index.
    const rebuilt = prepareNavigationRoute(route);
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.disposed).toBe(false);
    expect(engine.createIndexSpy).toHaveBeenCalledTimes(2);

    disposePreparedNavigationRoute(route);
    disposePreparedNavigationRoute(route);
    disposePreparedNavigationRoute(null);
    disposePreparedNavigationRoute(undefined);
    disposePreparedNavigationRoute({});
  });

  it('computeNavigationState réutilise l’itinéraire préparé entre les relevés', () => {
    const engine = createSpyEngine();
    setGeoEngine(engine);
    const route = makeRoute();

    const first = computeNavigationState(route, { lat: A.lat, lon: A.lon + 0.003 });
    const second = computeNavigationState(route, { lat: MID.lat, lon: MID.lon + 0.002 });
    expect(engine.createIndexSpy).toHaveBeenCalledTimes(1);
    expect(first.segmentIndex).toBe(0);
    expect(first.speedLimitKmh).toBe(30);
    expect(second.segmentIndex).toBe(1);
    expect(second.speedLimitKmh).toBe(70);
    expect(first.steps).toHaveLength(2);

    disposePreparedNavigationRoute(route);
  });

  it('createNavigationSimulation utilise la localisation de l’itinéraire préparé', () => {
    const base = new JsGeoEngine();
    const locateSpy = vi.fn();
    const projectSpy = vi.fn();
    const engine: GeoEngine = {
      kind: 'js',
      haversineMeters: base.haversineMeters.bind(base),
      bearingDegrees: base.bearingDegrees.bind(base),
      normalizeBearing: base.normalizeBearing.bind(base),
      createRouteIndex: geometry => {
        const handle = base.createRouteIndex(geometry);
        if (!handle) return null;
        return {
          get lengthMeters() {
            return handle.lengthMeters;
          },
          get disposed() {
            return handle.disposed;
          },
          project: point => {
            projectSpy(point);
            return handle.project(point);
          },
          locate: distance => {
            locateSpy(distance);
            return handle.locate(distance);
          },
          dispose: () => handle.dispose(),
        };
      },
    };
    setGeoEngine(engine);
    const route = makeRoute();

    const simulation = createNavigationSimulation(route, { timeScale: 5 });
    expect(simulation).not.toBeNull();
    simulation!.sample();
    simulation!.advance(1000);
    expect(locateSpy).toHaveBeenCalled();
    expect(projectSpy).not.toHaveBeenCalled();

    computeNavigationState(route, { lat: A.lat, lon: A.lon + 0.001 });
    expect(projectSpy).toHaveBeenCalledTimes(1);
    disposePreparedNavigationRoute(route);
  });

  it('retombe sur le calcul JS quand la géométrie est invalide pour l’index', () => {
    const engine = createSpyEngine();
    setGeoEngine(engine);
    const route: RouteOption = {
      ...makeRoute(),
      geometry: [A, MID, { lat: Number.NaN, lon: 4.842 }, B],
    };

    const prepared = prepareNavigationRoute(route);
    expect(engine.createIndexSpy).toHaveBeenCalledTimes(1);
    const projection = prepared.project({ lat: A.lat, lon: A.lon + 0.003 });
    expect(projection).not.toBeNull();
    expect(projection!.segmentIndex).toBe(0);
    const located = prepared.locate(0);
    expect(located.position.lat).toBeCloseTo(A.lat, 9);
    disposePreparedNavigationRoute(route);
  });

  it('retombe sur la localisation JS si l’index ne répond pas (index libéré)', () => {
    const engine = createSpyEngine();
    setGeoEngine(engine);
    const route = makeRoute();
    const prepared = prepareNavigationRoute(route);
    // Simule un handle WASM devenu inutilisable sans passer par dispose().
    const internal = prepared as unknown as { isDisposed: boolean };
    internal.isDisposed = true;
    const located = prepared.locate(prepared.routeLengthMeters / 2);
    expect(located.position.lon).toBeGreaterThan(MID.lon);
    expect(located.heading).toBeCloseTo(90, 0);
    disposePreparedNavigationRoute(route);
  });
});
