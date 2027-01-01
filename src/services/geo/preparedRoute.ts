import type { MapCoords } from '@/types/geo';
import type { RouteSpeedLimitRange, RouteStep } from '@/types/routing';
import {
  computeCumulativeDistances,
  normalizeRouteSpeedLimits,
  projectOnRoute,
  resolveNavigationSteps,
  type NavigationRoute,
  type RouteProjection,
} from '@/utils/navigation';
import {
  getGeoEngine,
  locateAlongGeometry,
  type RouteIndexHandle,
  type RouteLocationResult,
} from './geoEngine';

/**
 * Façade d'un itinéraire préparé pour la navigation : normalise les étapes une
 * fois, cumule les distances, expose les bornes métriques des étapes et délègue
 * la projection/localisation à l'index du moteur géométrique (WASM ou JS).
 */
export interface PreparedNavigationRoute {
  readonly geometry: readonly MapCoords[];
  readonly steps: readonly RouteStep[];
  readonly cumulative: readonly number[];
  readonly routeLengthMeters: number;
  readonly stepStartMeters: readonly number[];
  readonly stepEndMeters: readonly number[];
  readonly speedLimits: readonly RouteSpeedLimitRange[];
  readonly disposed: boolean;
  project(point: MapCoords): RouteProjection | null;
  locate(distanceMeters: number): RouteLocationResult;
  dispose(): void;
}

class PreparedRoute implements PreparedNavigationRoute {
  private readonly index: RouteIndexHandle | null;
  private isDisposed = false;

  constructor(
    readonly geometry: readonly MapCoords[],
    readonly steps: readonly RouteStep[],
    readonly cumulative: readonly number[],
    readonly routeLengthMeters: number,
    readonly stepStartMeters: readonly number[],
    readonly stepEndMeters: readonly number[],
    readonly speedLimits: readonly RouteSpeedLimitRange[],
    index: RouteIndexHandle | null,
  ) {
    this.index = index;
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  project(point: MapCoords): RouteProjection | null {
    if (!this.isDisposed && this.index) {
      return this.index.project(point);
    }
    return projectOnRoute(point, this.geometry);
  }

  locate(distanceMeters: number): RouteLocationResult {
    if (!this.isDisposed && this.index) {
      const located = this.index.locate(distanceMeters);
      if (located) return located;
    }
    return (
      locateAlongGeometry(
        this.geometry,
        this.cumulative,
        this.routeLengthMeters,
        distanceMeters,
      ) ?? { position: { lat: 0, lon: 0 }, heading: 0 }
    );
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.index?.dispose();
  }
}

const preparedRoutes = new WeakMap<object, PreparedNavigationRoute>();

function buildPreparedRoute(route: NavigationRoute): PreparedNavigationRoute {
  const geometry = Array.isArray(route.geometry) ? route.geometry : [];
  const cumulative = computeCumulativeDistances(geometry);
  const routeLengthMeters = geometry.length > 0 ? (cumulative[cumulative.length - 1] ?? 0) : 0;
  const steps = resolveNavigationSteps(route);
  const maxGeometryIndex = Math.max(0, geometry.length - 1);
  const clampIndex = (index: number): number =>
    Math.min(maxGeometryIndex, Math.max(0, index));
  const stepStartMeters = steps.map(
    step => cumulative[clampIndex(step.geometryIndex)] ?? 0,
  );
  const stepEndMeters = steps.map(
    step => cumulative[clampIndex(step.endGeometryIndex)] ?? 0,
  );
  const speedLimits = normalizeRouteSpeedLimits(route.speedLimits, geometry.length);
  const index = getGeoEngine().createRouteIndex(geometry);
  return new PreparedRoute(
    geometry,
    steps,
    cumulative,
    routeLengthMeters,
    stepStartMeters,
    stepEndMeters,
    speedLimits,
    index,
  );
}

/**
 * Retourne l'itinéraire préparé pour `route`, mémoïsé par référence (WeakMap)
 * afin que chaque relevé GPS réutilise distances, étapes et index WASM.
 */
export function prepareNavigationRoute(route: NavigationRoute): PreparedNavigationRoute {
  const key = route as object;
  const existing = preparedRoutes.get(key);
  if (existing && !existing.disposed) return existing;
  const prepared = buildPreparedRoute(route);
  preparedRoutes.set(key, prepared);
  return prepared;
}

/**
 * Libère l'index WASM associé à `route` (changement d'itinéraire, arrêt ou
 * fin de session). Un futur appel à `prepareNavigationRoute` le reconstruira.
 */
export function disposePreparedNavigationRoute(route: unknown): void {
  if (!route || typeof route !== 'object') return;
  const existing = preparedRoutes.get(route as object);
  if (!existing) return;
  existing.dispose();
  preparedRoutes.delete(route as object);
}
