export interface GeocodingPlace {
  id: string;
  label: string;
  subtitle: string | null;
  lat: number;
  lon: number;
  type: string | null;
}

export interface GeocodingSearchResponse {
  results: GeocodingPlace[];
}

export interface MapCoords {
  lat: number;
  lon: number;
}

export interface MapViewportState {
  center: MapCoords;
  zoom: number;
  bearing: number;
}

export type MapStatus = 'loading' | 'ready' | 'error';
export type GpsStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';
export type SearchStatus = 'idle' | 'loading' | 'results' | 'empty' | 'error';

export type GeolocationOutcome =
  | { status: 'granted'; location: MapCoords; accuracy?: number }
  | { status: 'denied' }
  | { status: 'unavailable' };
