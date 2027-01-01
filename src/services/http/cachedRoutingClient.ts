import { fr } from '@/i18n/fr';
import { ROUTE_AVOID_KEYS } from '@/types/routing';
import {
  RoutingApiError,
  type CalculateRouteParams,
  type RoutingClient,
} from '@/services/routing';
import type { RouteOption } from '@/types/routing';
import {
  createCachedResource,
  DEFAULT_CACHED_ROUTING_MAX_ENTRIES,
  DEFAULT_CACHED_ROUTING_TTL_MS,
  type CacheSource,
  type CachedResourceOptions,
} from './cachedResource';
import type { CircuitBreaker } from './circuitBreaker';

export interface CachedRoutingClientOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
  breaker?: CircuitBreaker | null;
}

export interface CachedRoutingClient extends RoutingClient {
  clear(): void;
  readonly breaker: CircuitBreaker | null;
}

const routeSources = new WeakMap<object, CacheSource>();

export function markRoutingRoutes(routes: RouteOption[], source: CacheSource): RouteOption[] {
  routeSources.set(routes, source);
  return routes;
}

export function getRoutingRouteSource(
  routes: readonly RouteOption[] | null | undefined,
): CacheSource | undefined {
  if (!routes) return undefined;
  return routeSources.get(routes) ?? routeSources.get(routes as object);
}

/** Clé canonique exacte : toute variation d'un paramètre change la clé. */
export function routingRequestKey(params: CalculateRouteParams): string {
  const avoid = params.avoid ?? {};
  return JSON.stringify([
    [params.from.lat, params.from.lon],
    [params.to.lat, params.to.lon],
    params.profile,
    params.alternatives ?? 2,
    ROUTE_AVOID_KEYS.map(key => avoid[key] ?? false),
    params.traffic ?? false,
  ]);
}

export function withRoutingCache(
  client: RoutingClient,
  options: CachedRoutingClientOptions = {},
): CachedRoutingClient {
  const resourceOptions: CachedResourceOptions<CalculateRouteParams, RouteOption[]> = {
    ttlMs: options.ttlMs ?? DEFAULT_CACHED_ROUTING_TTL_MS,
    maxEntries: options.maxEntries ?? DEFAULT_CACHED_ROUTING_MAX_ENTRIES,
    now: options.now,
    breaker: options.breaker,
    keyOf: routingRequestKey,
    fetch: params => client.calculateRoute(params),
    mark: markRoutingRoutes,
    isFallbackEligible: error =>
      error instanceof RoutingApiError &&
      (error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server'),
    isBreakerFailure: error =>
      error instanceof RoutingApiError &&
      (error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server'),
    createAbortedError: () => new RoutingApiError(fr.routing.errorAborted, 'aborted'),
  };
  const resource = createCachedResource<CalculateRouteParams, RouteOption[]>(
    params => client.calculateRoute(params),
    resourceOptions,
  );

  return {
    calculateRoute: params => resource.call(params),
    clear: resource.clear,
    breaker: resource.breaker,
  };
}
