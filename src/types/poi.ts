import type { GeocodingPlace, MapCoords } from './geo';

export type PoiCategory = 'fuel';

export type PoiOriginSource = 'gps' | 'map';

export type PoiLocationStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';

export interface NearbyPoi {
  id: string;
  name: string;
  subtitle: string | null;
  lat: number;
  lon: number;
  type: string | null;
  category: PoiCategory;
  distanceMeters: number;
  place: GeocodingPlace;
}

export interface PoiSearchFilters {
  origin: MapCoords;
  query?: string;
  radiusKm: number;
}

/** Résultats de recherche POI partagés avec la carte pour y afficher des repères. */
export interface PoiMapResults {
  pois: NearbyPoi[];
  origin: MapCoords | null;
}
