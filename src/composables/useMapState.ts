import { ref } from 'vue';
import { getMapConfig } from '@/config/mapConfig';
import type {
  GeocodingPlace,
  GpsStatus,
  MapCoords,
  MapStatus,
  MapViewportState,
} from '@/types/geo';

const config = getMapConfig();

const viewport = ref<MapViewportState>({
  center: { ...config.defaultCenter },
  zoom: config.defaultZoom,
  bearing: 0,
});
const selectedPlace = ref<GeocodingPlace | null>(null);
const userLocation = ref<MapCoords | null>(null);
const mapStatus = ref<MapStatus>('loading');
const gpsStatus = ref<GpsStatus>('idle');
const gpsMessage = ref('');
const networkOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

export function useMapState() {
  return {
    viewport,
    selectedPlace,
    userLocation,
    mapStatus,
    gpsStatus,
    gpsMessage,
    networkOnline,
    setViewport(next: MapViewportState) {
      viewport.value = next;
    },
    setSelectedPlace(place: GeocodingPlace | null) {
      selectedPlace.value = place;
    },
    setUserLocation(coords: MapCoords | null) {
      userLocation.value = coords;
    },
    setMapStatus(status: MapStatus) {
      mapStatus.value = status;
    },
    setGpsState(status: GpsStatus, message = '') {
      gpsStatus.value = status;
      gpsMessage.value = message;
    },
    setNetworkOnline(online: boolean) {
      networkOnline.value = online;
    },
  };
}
