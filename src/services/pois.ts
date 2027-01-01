import { fr } from '@/i18n/fr';
import { GeocodingApiError, type GeocodingClient } from '@/services/geocoding';
import type { GeocodingPlace, MapCoords } from '@/types/geo';
import { buildPoiSearchQuery } from '@/utils/poiFilters';

export const DEFAULT_POI_LIMIT = 10;

export type PoiErrorKind = 'network' | 'timeout' | 'server' | 'aborted';

export class PoiApiError extends Error {
  constructor(
    message: string,
    readonly kind: PoiErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'PoiApiError';
  }
}

export interface NearbyPoisParams {
  query: string;
  center: MapCoords;
  limit?: number;
  signal?: AbortSignal;
}

export interface PoiClient {
  searchNearby(params: NearbyPoisParams): Promise<GeocodingPlace[]>;
}

function messageForKind(kind: PoiErrorKind): string {
  switch (kind) {
    case 'timeout':
      return fr.explore.errors.timeout;
    case 'server':
      return fr.explore.errors.server;
    case 'aborted':
      return fr.explore.errors.aborted;
    default:
      return fr.explore.errors.network;
  }
}

/**
 * Adaptateur POI au-dessus du client de géocodage existant : aucune nouvelle
 * route backend n'est nécessaire pour le premier jalon stations-service.
 */
export function createPoiClient(geocodingClient: GeocodingClient): PoiClient {
  return {
    async searchNearby(params: NearbyPoisParams): Promise<GeocodingPlace[]> {
      const requestedLimit = params.limit ?? DEFAULT_POI_LIMIT;
      const limit = Math.min(
        DEFAULT_POI_LIMIT,
        Math.max(1, Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : DEFAULT_POI_LIMIT),
      );

      try {
        return await geocodingClient.search({
          q: buildPoiSearchQuery(params.query),
          limit,
          near: params.center,
          signal: params.signal,
          lang: 'fr',
        });
      } catch (error) {
        if (error instanceof PoiApiError) throw error;
        if (error instanceof GeocodingApiError) {
          throw new PoiApiError(messageForKind(error.kind), error.kind, error.status);
        }
        throw new PoiApiError(fr.explore.errors.network, 'network');
      }
    },
  };
}
