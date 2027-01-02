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

export type GeolocationWatchError = 'denied' | 'unavailable';

export interface GeolocationSample {
  lat: number;
  lon: number;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  timestamp: number;
  altitude?: number | null;
  altitudeAccuracy?: number | null;
  speedAccuracy?: number | null;
  headingAccuracy?: number | null;
}

export type GnssQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'none';
export type SpeedSource = 'gnss' | 'fused' | 'derived' | 'none';
export type SpeedConfidence = 'high' | 'medium' | 'low' | 'none';

export interface GeolocationWatchOptions {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
}

export interface GeolocationWatchHandle {
  remove(): void;
}

export type GeolocationWatchCallback = (sample: GeolocationSample) => void;
export type GeolocationWatchErrorCallback = (error: GeolocationWatchError) => void;
