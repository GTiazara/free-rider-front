import { computed, readonly, ref } from 'vue';
import { fr } from '@/i18n/fr';
import type { GeolocationAdapter } from '@/services/geolocation';
import { PoiApiError, type PoiClient } from '@/services/pois';
import type { GeocodingPlace, MapCoords, SearchStatus } from '@/types/geo';
import type {
  NearbyPoi,
  PoiLocationStatus,
  PoiOriginSource,
} from '@/types/poi';
import { filterFuelStations } from '@/utils/poiFilters';

export const POI_RADIUS_OPTIONS_KM = [5, 10, 20, 50] as const;
export type PoiRadiusKm = (typeof POI_RADIUS_OPTIONS_KM)[number];

export interface UseNearbyPoisOptions {
  client: PoiClient;
  geolocation: Pick<GeolocationAdapter, 'getCurrentPosition'>;
  getMapCenter: () => MapCoords;
  debounceMs?: number;
  defaultRadiusKm?: PoiRadiusKm;
  onLocationResolved?: (location: MapCoords) => void;
  onLocationFailed?: (status: 'denied' | 'unavailable') => void;
}

export function useNearbyPois(options: UseNearbyPoisOptions) {
  const debounceMs = options.debounceMs ?? 300;
  const defaultRadius = POI_RADIUS_OPTIONS_KM.includes(
    (options.defaultRadiusKm ?? 10) as PoiRadiusKm,
  )
    ? (options.defaultRadiusKm ?? 10)
    : 10;

  const query = ref('');
  const origin = ref<MapCoords | null>(null);
  const originSource = ref<PoiOriginSource | null>(null);
  const locationStatus = ref<PoiLocationStatus>('idle');
  const radiusKm = ref<PoiRadiusKm>(defaultRadius as PoiRadiusKm);
  const rawStatus = ref<SearchStatus>('idle');
  const rawPlaces = ref<GeocodingPlace[]>([]);
  const errorMessage = ref('');

  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeController: AbortController | null = null;
  let requestSeq = 0;

  const results = computed<NearbyPoi[]>(() => {
    if (!origin.value) return [];
    return filterFuelStations(rawPlaces.value, {
      origin: origin.value,
      query: query.value,
      radiusKm: radiusKm.value,
    });
  });

  const status = computed<SearchStatus>(() => {
    if (rawStatus.value === 'results' && results.value.length === 0) {
      return 'empty';
    }
    return rawStatus.value;
  });

  function cancelPending() {
    requestSeq += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  async function executeSearch() {
    cancelPending();

    const center = origin.value;
    if (!center) {
      rawPlaces.value = [];
      rawStatus.value = 'idle';
      errorMessage.value = '';
      return;
    }

    const controller = new AbortController();
    activeController = controller;
    const seq = requestSeq;

    rawStatus.value = 'loading';
    errorMessage.value = '';

    try {
      const places = await options.client.searchNearby({
        query: query.value,
        center,
        signal: controller.signal,
      });
      if (seq !== requestSeq) return;
      rawPlaces.value = places;
      rawStatus.value = 'results';
    } catch (error) {
      if (seq !== requestSeq) return;
      if (error instanceof PoiApiError && error.kind === 'aborted') return;
      rawPlaces.value = [];
      rawStatus.value = 'error';
      errorMessage.value =
        error instanceof PoiApiError ? error.message : fr.explore.errors.network;
    } finally {
      if (seq === requestSeq) {
        activeController = null;
      }
    }
  }

  async function requestLocation() {
    if (locationStatus.value === 'locating') return;

    locationStatus.value = 'locating';
    const outcome = await options.geolocation.getCurrentPosition();

    if (outcome.status === 'granted') {
      locationStatus.value = 'granted';
      origin.value = outcome.location;
      originSource.value = 'gps';
      options.onLocationResolved?.(outcome.location);
      await executeSearch();
      return;
    }

    locationStatus.value = outcome.status;
    options.onLocationFailed?.(outcome.status);
  }

  async function useMapCenter() {
    locationStatus.value = 'idle';
    origin.value = { ...options.getMapCenter() };
    originSource.value = 'map';
    await executeSearch();
  }

  function setQuery(nextQuery: string) {
    query.value = nextQuery;
    cancelPending();

    if (!origin.value) return;

    timer = setTimeout(() => {
      timer = null;
      void executeSearch();
    }, debounceMs);
  }

  function setRadiusKm(nextRadius: PoiRadiusKm) {
    if (!POI_RADIUS_OPTIONS_KM.includes(nextRadius)) return;
    radiusKm.value = nextRadius;
  }

  function retry() {
    void executeSearch();
  }

  function resetOrigin() {
    cancelPending();
    origin.value = null;
    originSource.value = null;
    locationStatus.value = 'idle';
    rawPlaces.value = [];
    rawStatus.value = 'idle';
    errorMessage.value = '';
  }

  function dispose() {
    cancelPending();
  }

  return {
    query: readonly(query),
    origin: readonly(origin),
    originSource: readonly(originSource),
    locationStatus: readonly(locationStatus),
    radiusKm: readonly(radiusKm),
    status,
    results,
    errorMessage: readonly(errorMessage),
    requestLocation,
    useMapCenter,
    setQuery,
    setRadiusKm,
    retry,
    resetOrigin,
    dispose,
  };
}
