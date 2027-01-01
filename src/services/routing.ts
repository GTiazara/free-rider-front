import { fr } from '@/i18n/fr';
import { isAbortError, isTimeoutError, resilientFetch } from '@/services/http/resilientFetch';
import { runWithRetry, type RetryOptions } from '@/services/http/retryPolicy';
import type { MapCoords } from '@/types/geo';
import {
  normalizeSpeedLimitKmh,
  ROUTE_AVOID_KEYS,
  ROUTE_PROFILES,
  type RouteAvoidOptions,
  type RouteLane,
  type RouteOption,
  type RouteProfile,
  type RouteSpeedLimitRange,
  type RouteStep,
  type RoutingResponse,
} from '@/types/routing';

export type RoutingErrorKind = 'network' | 'timeout' | 'server' | 'no-route' | 'aborted';

export class RoutingApiError extends Error {
  constructor(
    message: string,
    readonly kind: RoutingErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'RoutingApiError';
  }
}

export interface CalculateRouteParams {
  from: MapCoords;
  to: MapCoords;
  profile: RouteProfile;
  alternatives?: number;
  avoid?: Partial<RouteAvoidOptions>;
  traffic?: boolean;
  signal?: AbortSignal;
}

export interface RoutingClient {
  calculateRoute(params: CalculateRouteParams): Promise<RouteOption[]>;
}

export interface RoutingClientOptions {
  /** Délai maximal d'une tentative (ms). Absent = pas de timeout propre. */
  timeoutMs?: number;
  /** Politique de réessai des erreurs réseau/timeouts client. */
  retry?: RetryOptions;
}

function isRetryableRoutingError(error: unknown): boolean {
  if (!(error instanceof RoutingApiError)) return false;
  if (error.kind === 'network') return true;
  // `timeout` avec un statut = réponse HTTP 504 du serveur : jamais réessayée.
  return error.kind === 'timeout' && error.status === undefined;
}

function isValidLatitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

function isValidLongitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function clampGeometryIndex(value: unknown, geometryLength: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const index = Math.trunc(value);
  return Math.min(Math.max(0, geometryLength - 1), Math.max(0, index));
}

function normalizeLane(raw: unknown): RouteLane | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { directions?: unknown; valid?: unknown; active?: unknown };
  if (!Array.isArray(candidate.directions)) return null;
  const directions: string[] = [];
  for (const direction of candidate.directions) {
    if (typeof direction !== 'string') continue;
    const trimmed = direction.trim();
    if (trimmed.length > 0) directions.push(trimmed);
  }
  if (directions.length === 0) return null;
  return {
    directions,
    valid: candidate.valid === true,
    active: candidate.active === true,
  };
}

function normalizeStep(raw: unknown, index: number, geometryLength: number): RouteStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const instruction =
    typeof candidate.instruction === 'string' && candidate.instruction.trim().length > 0
      ? candidate.instruction.trim()
      : null;
  if (!instruction) return null;

  const verbalInstruction =
    typeof candidate.verbalInstruction === 'string' && candidate.verbalInstruction.trim().length > 0
      ? candidate.verbalInstruction.trim()
      : instruction;

  const streetNames = Array.isArray(candidate.streetNames)
    ? candidate.streetNames
        .filter((name): name is string => typeof name === 'string')
        .map(name => name.trim())
        .filter(name => name.length > 0)
    : [];

  const lanes: RouteLane[] = [];
  if (Array.isArray(candidate.lanes)) {
    for (const rawLane of candidate.lanes) {
      const lane = normalizeLane(rawLane);
      if (lane) lanes.push(lane);
    }
  }

  const parsedStart = clampGeometryIndex(candidate.geometryIndex, geometryLength);
  const parsedEnd = clampGeometryIndex(candidate.endGeometryIndex, geometryLength);
  const geometryIndex = parsedStart ?? 0;
  const endGeometryIndex = parsedEnd !== null && parsedEnd >= geometryIndex ? parsedEnd : geometryIndex;

  const maneuverType =
    typeof candidate.maneuverType === 'number' &&
    Number.isInteger(candidate.maneuverType) &&
    candidate.maneuverType >= 0
      ? candidate.maneuverType
      : 0;

  const roundaboutExitCount =
    typeof candidate.roundaboutExitCount === 'number' &&
    Number.isInteger(candidate.roundaboutExitCount) &&
    candidate.roundaboutExitCount >= 0
      ? candidate.roundaboutExitCount
      : null;

  return {
    index,
    instruction,
    verbalInstruction,
    distanceMeters: isNonNegativeNumber(candidate.distanceMeters)
      ? Math.round(candidate.distanceMeters)
      : 0,
    durationSeconds: isNonNegativeNumber(candidate.durationSeconds)
      ? Math.round(candidate.durationSeconds)
      : 0,
    geometryIndex,
    endGeometryIndex,
    streetNames,
    maneuverType,
    roundaboutExitCount,
    lanes,
    speedLimitKmh: normalizeSpeedLimitKmh(candidate.speedLimitKmh),
  };
}

function normalizeSteps(raw: unknown, geometryLength: number): RouteStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: RouteStep[] = [];
  for (const item of raw) {
    const step = normalizeStep(item, steps.length, geometryLength);
    if (step) steps.push(step);
  }
  return steps;
}

function normalizeSpeedLimitRanges(
  raw: unknown,
  geometryLength: number,
): RouteSpeedLimitRange[] {
  if (!Array.isArray(raw) || geometryLength < 2) return [];
  const ranges: RouteSpeedLimitRange[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as {
      startGeometryIndex?: unknown;
      endGeometryIndex?: unknown;
      speedLimitKmh?: unknown;
    };
    const limit = normalizeSpeedLimitKmh(candidate.speedLimitKmh);
    if (limit === null) continue;
    const start = clampGeometryIndex(candidate.startGeometryIndex, geometryLength);
    const end = clampGeometryIndex(candidate.endGeometryIndex, geometryLength);
    if (start === null || end === null || end <= start) continue;
    ranges.push({ startGeometryIndex: start, endGeometryIndex: end, speedLimitKmh: limit });
  }
  ranges.sort(
    (a, b) => a.startGeometryIndex - b.startGeometryIndex || a.endGeometryIndex - b.endGeometryIndex,
  );
  return ranges;
}

function normalizeRoute(raw: unknown): RouteOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<RouteOption>;
  if (typeof candidate.id !== 'string' || candidate.id.trim() === '') return null;
  if (
    typeof candidate.profile !== 'string' ||
    !(ROUTE_PROFILES as readonly string[]).includes(candidate.profile)
  ) {
    return null;
  }
  if (!isNonNegativeNumber(candidate.distanceMeters)) return null;
  if (!isNonNegativeNumber(candidate.durationSeconds)) return null;
  if (!Array.isArray(candidate.geometry) || candidate.geometry.length === 0) return null;

  const geometry: MapCoords[] = [];
  for (const point of candidate.geometry) {
    if (!point || typeof point !== 'object') return null;
    const { lat, lon } = point as { lat?: unknown; lon?: unknown };
    if (!isValidLatitude(lat) || !isValidLongitude(lon)) return null;
    geometry.push({ lat, lon });
  }

  const speedLimits = normalizeSpeedLimitRanges(
    (candidate as { speedLimits?: unknown }).speedLimits,
    geometry.length,
  );
  const route: RouteOption = {
    id: candidate.id,
    profile: candidate.profile as RouteProfile,
    distanceMeters: candidate.distanceMeters,
    durationSeconds: candidate.durationSeconds,
    geometry,
    steps: normalizeSteps(candidate.steps, geometry.length),
  };
  if (speedLimits.length > 0) route.speedLimits = speedLimits;
  return route;
}

export function normalizeRouteOption(raw: unknown): RouteOption | null {
  return normalizeRoute(raw);
}

export function createRoutingClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  options: RoutingClientOptions = {},
): RoutingClient {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs;
  const useTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0;
  const retryOptions: RetryOptions = {
    attempts: 1,
    ...options.retry,
    shouldRetry: options.retry?.shouldRetry ?? isRetryableRoutingError,
  };

  async function requestOnce(params: CalculateRouteParams): Promise<RouteOption[]> {
    const url = new URL(
      `${normalizedBase}/routing/route`,
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
    );
    url.searchParams.set('fromLat', String(params.from.lat));
    url.searchParams.set('fromLon', String(params.from.lon));
    url.searchParams.set('toLat', String(params.to.lat));
    url.searchParams.set('toLon', String(params.to.lon));
    url.searchParams.set('profile', params.profile);
    url.searchParams.set('alternatives', String(params.alternatives ?? 2));
    for (const key of ROUTE_AVOID_KEYS) {
      url.searchParams.set(key, String(params.avoid?.[key] ?? false));
    }
    url.searchParams.set('traffic', String(params.traffic ?? false));

    try {
      // Sans option de timeout, le signal externe est transmis tel quel (contrat historique).
      const response = useTimeout
        ? await resilientFetch(
            url.toString(),
            { method: 'GET', headers: { Accept: 'application/json' } },
            { signal: params.signal, timeoutMs, fetchImpl },
          )
        : await fetchImpl(url.toString(), {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: params.signal,
          });

      if (response.status === 504) {
        throw new RoutingApiError(fr.routing.errorTimeout, 'timeout', 504);
      }
      if (response.status === 422) {
        throw new RoutingApiError(fr.routing.errorNoRoute, 'no-route', 422);
      }
      if (!response.ok) {
        throw new RoutingApiError(fr.routing.errorServer, 'server', response.status);
      }

      let payload: Partial<RoutingResponse>;
      try {
        payload = (await response.json()) as Partial<RoutingResponse>;
      } catch (error) {
        if (isAbortError(error)) {
          throw new RoutingApiError(fr.routing.errorAborted, 'aborted');
        }
        if (isTimeoutError(error)) {
          throw new RoutingApiError(fr.routing.errorTimeout, 'timeout');
        }
        throw new RoutingApiError(fr.routing.errorServer, 'server', response.status);
      }

      if (!payload || !Array.isArray(payload.routes)) {
        throw new RoutingApiError(fr.routing.errorServer, 'server', response.status);
      }

      const routes: RouteOption[] = [];
      for (const raw of payload.routes) {
        const route = normalizeRoute(raw);
        if (!route) {
          throw new RoutingApiError(fr.routing.errorServer, 'server', response.status);
        }
        routes.push(route);
      }
      return routes;
    } catch (error) {
      if (error instanceof RoutingApiError) {
        throw error;
      }
      if (isTimeoutError(error)) {
        throw new RoutingApiError(fr.routing.errorTimeout, 'timeout');
      }
      if (isAbortError(error)) {
        throw new RoutingApiError(fr.routing.errorAborted, 'aborted');
      }
      throw new RoutingApiError(fr.routing.errorNetwork, 'network');
    }
  }

  return {
    calculateRoute(params: CalculateRouteParams): Promise<RouteOption[]> {
      return runWithRetry(() => requestOnce(params), retryOptions);
    },
  };
}
