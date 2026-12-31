import { fr } from '@/i18n/fr';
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

export function createGeocodingClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): GeocodingClient {
  const normalizedBase = baseUrl.replace(/\/$/, '');

  return {
    async search(params: SearchPlacesParams): Promise<GeocodingPlace[]> {
      const url = new URL(`${normalizedBase}/geocoding/search`, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
      url.searchParams.set('q', params.q.trim());
      url.searchParams.set('limit', String(params.limit ?? 8));
      url.searchParams.set('lang', params.lang ?? 'fr');
      if (params.near) {
        url.searchParams.set('lat', String(params.near.lat));
        url.searchParams.set('lon', String(params.near.lon));
      }

      try {
        const response = await fetchImpl(url.toString(), {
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
        if (error instanceof Error && error.name === 'AbortError') {
          throw new GeocodingApiError('Requête annulée.', 'aborted');
        }
        throw new GeocodingApiError(fr.search.errorNetwork, 'network');
      }
    },
  };
}
