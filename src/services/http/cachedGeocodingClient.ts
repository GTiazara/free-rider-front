import { fr } from '@/i18n/fr';
import {
  GeocodingApiError,
  type GeocodingClient,
  type SearchPlacesParams,
} from '@/services/geocoding';
import type { GeocodingPlace } from '@/types/geo';
import {
  createCachedResource,
  DEFAULT_CACHED_GEOCODING_MAX_ENTRIES,
  DEFAULT_CACHED_GEOCODING_TTL_MS,
  type CacheSource,
  type CachedResourceOptions,
} from './cachedResource';
import type { CircuitBreaker } from './circuitBreaker';

export interface CachedGeocodingClientOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
  breaker?: CircuitBreaker | null;
}

export interface CachedGeocodingClient extends GeocodingClient {
  clear(): void;
  readonly breaker: CircuitBreaker | null;
}

const placeSources = new WeakMap<object, CacheSource>();

export function markGeocodingPlaces(
  places: GeocodingPlace[],
  source: CacheSource,
): GeocodingPlace[] {
  placeSources.set(places, source);
  return places;
}

export function getGeocodingPlaceSource(
  places: readonly GeocodingPlace[] | null | undefined,
): CacheSource | undefined {
  if (!places) return undefined;
  return placeSources.get(places) ?? placeSources.get(places as object);
}

/** Clé canonique exacte d'une recherche (texte normalisé comme envoyé au backend). */
export function geocodingRequestKey(params: SearchPlacesParams): string {
  const near = params.near ?? null;
  return JSON.stringify([
    params.q.trim(),
    params.limit ?? 8,
    near ? [near.lat, near.lon] : null,
    params.lang ?? 'fr',
  ]);
}

export function withGeocodingCache(
  client: GeocodingClient,
  options: CachedGeocodingClientOptions = {},
): CachedGeocodingClient {
  const resourceOptions: CachedResourceOptions<SearchPlacesParams, GeocodingPlace[]> = {
    ttlMs: options.ttlMs ?? DEFAULT_CACHED_GEOCODING_TTL_MS,
    maxEntries: options.maxEntries ?? DEFAULT_CACHED_GEOCODING_MAX_ENTRIES,
    now: options.now,
    breaker: options.breaker,
    keyOf: geocodingRequestKey,
    fetch: params => client.search(params),
    mark: markGeocodingPlaces,
    isFallbackEligible: error =>
      error instanceof GeocodingApiError &&
      (error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server'),
    isBreakerFailure: error =>
      error instanceof GeocodingApiError &&
      (error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server'),
    createAbortedError: () => new GeocodingApiError(fr.search.errorAborted, 'aborted'),
  };
  const resource = createCachedResource<SearchPlacesParams, GeocodingPlace[]>(
    params => client.search(params),
    resourceOptions,
  );

  return {
    search: params => resource.call(params),
    clear: resource.clear,
    breaker: resource.breaker,
  };
}
