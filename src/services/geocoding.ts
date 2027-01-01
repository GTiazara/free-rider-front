import { fr } from '@/i18n/fr';
import { isAbortError, isTimeoutError, resilientFetch } from '@/services/http/resilientFetch';
import { runWithRetry, type RetryOptions } from '@/services/http/retryPolicy';
import type { GeocodingPlace, GeocodingSearchResponse, MapCoords } from '@/types/geo';

export class GeocodingApiError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'timeout' | 'server' | 'aborted',
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GeocodingApiError';
  }
}

export interface SearchPlacesParams {
  q: string;
  limit?: number;
  near?: MapCoords | null;
  signal?: AbortSignal;
  lang?: string;
}

export interface GeocodingClient {
  search(params: SearchPlacesParams): Promise<GeocodingPlace[]>;
}

export interface GeocodingClientOptions {
  /** Délai maximal d'une tentative (ms). Absent = pas de timeout propre. */
  timeoutMs?: number;
  /** Politique de réessai des erreurs réseau/timeouts client. */
  retry?: RetryOptions;
}

function isRetryableGeocodingError(error: unknown): boolean {
  if (!(error instanceof GeocodingApiError)) return false;
  if (error.kind === 'network') return true;
  // `timeout` avec un statut = réponse HTTP 504 du serveur : jamais réessayée.
  return error.kind === 'timeout' && error.status === undefined;
}

export function createGeocodingClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  options: GeocodingClientOptions = {},
): GeocodingClient {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs;
  const useTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0;
  const retryOptions: RetryOptions = {
    attempts: 1,
    ...options.retry,
    shouldRetry: options.retry?.shouldRetry ?? isRetryableGeocodingError,
  };

  async function requestOnce(params: SearchPlacesParams): Promise<GeocodingPlace[]> {
    const url = new URL(
      `${normalizedBase}/geocoding/search`,
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
    );
    url.searchParams.set('q', params.q.trim());
    url.searchParams.set('limit', String(params.limit ?? 8));
    url.searchParams.set('lang', params.lang ?? 'fr');
    if (params.near) {
      url.searchParams.set('lat', String(params.near.lat));
      url.searchParams.set('lon', String(params.near.lon));
    }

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
        throw new GeocodingApiError(fr.search.errorTimeout, 'timeout', 504);
      }

      if (!response.ok) {
        throw new GeocodingApiError(fr.search.errorServer, 'server', response.status);
      }

      const payload = (await response.json()) as Partial<GeocodingSearchResponse>;
      if (!Array.isArray(payload.results)) {
        return [];
      }
      return payload.results;
    } catch (error) {
      if (error instanceof GeocodingApiError) {
        throw error;
      }
      if (isTimeoutError(error)) {
        throw new GeocodingApiError(fr.search.errorTimeout, 'timeout');
      }
      if (isAbortError(error)) {
        throw new GeocodingApiError(fr.search.errorAborted, 'aborted');
      }
      throw new GeocodingApiError(fr.search.errorNetwork, 'network');
    }
  }

  return {
    search(params: SearchPlacesParams): Promise<GeocodingPlace[]> {
      return runWithRetry(() => requestOnce(params), retryOptions);
    },
  };
}
