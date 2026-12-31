import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { IonicVue } from '@ionic/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, GeolocationOutcome } from '@/types/geo';
import { GeocodingApiError } from '@/services/geocoding';
import { useMapState } from '@/composables/useMapState';
import MapView from './MapView.vue';

const mockFlyTo = vi.fn();
const mockZoomIn = vi.fn();
const mockZoomOut = vi.fn();
const mockResetNorth = vi.fn();
const mockReloadStyle = vi.fn();
const mockResize = vi.fn();

const mockSearch = vi.fn();
const mockGetCurrentPosition = vi.fn<() => Promise<GeolocationOutcome>>();

vi.mock('@/components/map/MapCanvas.vue', () => ({
  default: {
    name: 'MapCanvas',
    props: ['styleUrl', 'initialViewport', 'userLocation', 'selectedPlace'],
    emits: ['statusChange', 'viewportChange', 'bearingChange'],
    template: '<div class="stub-map-canvas" />',
    setup(_props: unknown, { expose }: { expose: (exposed: Record<string, unknown>) => void }) {
      expose({
        flyTo: mockFlyTo,
        zoomIn: mockZoomIn,
        zoomOut: mockZoomOut,
        resetNorth: mockResetNorth,
        reloadStyle: mockReloadStyle,
        resize: mockResize,
      });
    },
  },
}));

vi.mock('@/services/geocoding', async () => {
  const actual = await vi.importActual<typeof import('@/services/geocoding')>('@/services/geocoding');
  return {
    ...actual,
    createGeocodingClient: () => ({
      search: mockSearch,
    }),
  };
});

vi.mock('@/services/geolocation', () => ({
  createGeolocationAdapter: () => ({
    getCurrentPosition: mockGetCurrentPosition,
  }),
}));

const lyon: GeocodingPlace = {
  id: 'photon:R:120965',
  label: 'Lyon',
  subtitle: 'Auvergne-Rhône-Alpes, France',
  lat: 45.75781,
  lon: 4.83201,
  type: 'city',
};

function mountMapView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: MapView }],
  });
  return mount(MapView, {
    global: {
      plugins: [[IonicVue, { mode: 'ios' }], router],
    },
  });
}

describe('MapView (intégration)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    const state = useMapState();
    state.setMapStatus('ready');
    state.setGpsState('idle');
    state.setNetworkOnline(true);
    state.setSelectedPlace(null);
    state.setUserLocation(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('recherche un lieu, le sélectionne, centre la carte et affiche/ferme la fiche', async () => {
    mockSearch.mockResolvedValue([lyon]);
    const wrapper = mountMapView();

    const input = wrapper.find('input[type="search"]');
    await input.setValue('Lyon');
    await vi.advanceTimersByTimeAsync(350);
    await flushPromises();

    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('Lyon');
    expect(wrapper.text()).toContain('Auvergne-Rhône-Alpes, France');

    await wrapper.find('.suggestion-item').trigger('click');
    await flushPromises();

    expect(mockFlyTo).toHaveBeenCalledWith({ lat: lyon.lat, lon: lyon.lon }, 15);
    expect(wrapper.find('.place-sheet').exists()).toBe(true);
    expect(wrapper.text()).toContain('45.75781, 4.83201');

    await wrapper.find('button[aria-label="Fermer la fiche du lieu"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('.place-sheet').exists()).toBe(false);
  });

  it('gère le refus GPS sans perturber le statut de la carte', async () => {
    mockGetCurrentPosition.mockResolvedValue({ status: 'denied' });
    const wrapper = mountMapView();

    await wrapper.find('button[aria-label="Me localiser"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain(fr.map.gpsDenied);
    expect(wrapper.text()).toContain(fr.status.gpsDenied);
    expect(useMapState().mapStatus.value).toBe('ready');

    await wrapper.find('button[aria-label="Fermer"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain(fr.map.gpsDenied);
  });

  it('centre la carte quand la localisation GPS est accordée', async () => {
    mockGetCurrentPosition.mockResolvedValue({
      status: 'granted',
      location: { lat: 48.8566, lon: 2.3522 },
      accuracy: 10,
    });
    const wrapper = mountMapView();

    await wrapper.find('button[aria-label="Me localiser"]').trigger('click');
    await flushPromises();

    expect(mockFlyTo).toHaveBeenCalledWith({ lat: 48.8566, lon: 2.3522 }, 15);
    expect(useMapState().gpsStatus.value).toBe('granted');
    expect(wrapper.text()).toContain(fr.status.gpsActive);
  });

  it('masque la pastille de chargement quand la liste de suggestions est ouverte', async () => {
    useMapState().setMapStatus('loading');
    mockSearch.mockReturnValue(new Promise(() => undefined));
    const wrapper = mountMapView();

    expect(wrapper.find('.loading-pill').exists()).toBe(true);

    await wrapper.find('input[type="search"]').setValue('Lyon');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();

    expect(wrapper.find('.search-dropdown').exists()).toBe(true);
    expect(wrapper.find('.loading-pill').exists()).toBe(false);
  });

  it('sépare les erreurs de tuiles et de recherche API', async () => {
    mockSearch.mockRejectedValue(new GeocodingApiError(fr.search.errorServer, 'server', 502));
    const wrapper = mountMapView();
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    mapStub.vm.$emit('statusChange', 'error');
    await flushPromises();
    expect(wrapper.text()).toContain(fr.map.tilesError);

    await wrapper.find('button[aria-label="Me localiser"]').exists();
    await wrapper.find('.banner-item .btn').trigger('click');
    expect(mockReloadStyle).toHaveBeenCalledTimes(1);

    await wrapper.find('input[type="search"]').setValue('Lyon');
    await vi.advanceTimersByTimeAsync(350);
    await flushPromises();
    expect(wrapper.text()).toContain(fr.search.errorServer);
  });

  it('relie les contrôles zoom et boussole au composant carte', async () => {
    const wrapper = mountMapView();

    await wrapper.find('button[aria-label="Zoomer"]').trigger('click');
    await wrapper.find('button[aria-label="Dézoomer"]').trigger('click');
    await wrapper.find('button[aria-label="Réorienter vers le nord"]').trigger('click');

    expect(mockZoomIn).toHaveBeenCalledTimes(1);
    expect(mockZoomOut).toHaveBeenCalledTimes(1);
    expect(mockResetNorth).toHaveBeenCalledTimes(1);
  });
});
