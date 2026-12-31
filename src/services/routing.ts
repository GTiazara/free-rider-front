import { fr } from '@/i18n/fr';
import type { MapCoords } from '@/types/geo';
import {
  ROUTE_AVOID_KEYS,
  ROUTE_PROFILES,
  type RouteAvoidOptions,
  type RouteOption,
  type RouteProfile,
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
  signal?: AbortSignal;
}

export interface RoutingClient {
  calculateRoute(params: CalculateRouteParams): Promise<RouteOption[]>;
}

function isValidLatitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

function isValidLongitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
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
  if (
    typeof candidate.distanceMeters !== 'number' ||
    !Number.isFinite(candidate.distanceMeters) ||
    candidate.distanceMeters < 0
  ) {
    return null;
  }
  if (
    typeof candidate.durationSeconds !== 'number' ||
    !Number.isFinite(candidate.durationSeconds) ||
    candidate.durationSeconds < 0
  ) {
    return null;
  }
  if (!Array.isArray(candidate.geometry) || candidate.geometry.length === 0) return null;

  const geometry: MapCoords[] = [];
  for (const point of candidate.geometry) {
    if (!point || typeof point !== 'object') return null;
    const { lat, lon } = point as { lat?: unknown; lon?: unknown };
    if (!isValidLatitude(lat) || !isValidLongitude(lon)) return null;
    geometry.push({ lat, lon });
  }

  return {
    id: candidate.id,
    profile: candidate.profile as RouteProfile,
    distanceMeters: candidate.distanceMeters,
    durationSeconds: candidate.durationSeconds,
    geometry,
  };
}

export function createRoutingClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): RoutingClient {
  const normalizedBase = baseUrl.replace(/\/$/, '');

  return {
    async calculateRoute(params: CalculateRouteParams): Promise<RouteOption[]> {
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

      try {
        const response = await fetchImpl(url.toString(), {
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
          if (error instanceof Error && error.name === 'AbortError') {
            throw new RoutingApiError(fr.routing.errorAborted, 'aborted');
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
        if (error instanceof Error && error.name === 'AbortError') {
          throw new RoutingApiError(fr.routing.errorAborted, 'aborted');
        }
        throw new RoutingApiError(fr.routing.errorNetwork, 'network');
      }
    },
  };
}
