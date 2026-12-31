import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { IonicVue } from '@ionic/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, GeolocationOutcome } from '@/types/geo';
import type { RouteOption } from '@/types/routing';
import { GeocodingApiError } from '@/services/geocoding';
import { RoutingApiError } from '@/services/routing';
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
const mockCalculateRoute = vi.fn();

vi.mock('@/components/map/MapCanvas.vue', () => ({
  default: {
    name: 'MapCanvas',
    props: [
      'styleUrl',
      'initialViewport',
      'userLocation',
      'selectedPlace',
      'routes',
      'selectedRouteId',
      'routeOriginMode',
      'routePaddingBottom',
    ],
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

vi.mock('@/services/routing', async () => {
  const actual = await vi.importActual<typeof import('@/services/routing')>('@/services/routing');
  return {
    ...actual,
    createRoutingClient: () => ({
      calculateRoute: mockCalculateRoute,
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

const primaryRoute: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometry: [
    { lat: 45.78, lon: 4.84 },
    { lat: lyon.lat, lon: lyon.lon },
  ],
};

const alternateRoute: RouteOption = {
  ...primaryRoute,
  id: 'alternate-1',
  distanceMeters: 10566,
  durationSeconds: 1430,
  geometry: [
    { lat: 45.78, lon: 4.84 },
    { lat: 45.765, lon: 4.86 },
    { lat: lyon.lat, lon: lyon.lon },
  ],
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

async function selectLyon(wrapper: VueWrapper) {
  await wrapper.find('input[type="search"]').setValue('Lyon');
  await vi.advanceTimersByTimeAsync(350);
  await flushPromises();
  await wrapper.find('.suggestion-item').trigger('click');
  await flushPromises();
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

  it('ouvre le panneau d’itinéraire sans GPS, calcule depuis le centre, sélectionne une alternative, change de profil puis ferme', async () => {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue([primaryRoute, alternateRoute]);
    const wrapper = mountMapView();
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });
    const center = { ...useMapState().viewport.value.center };

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await flushPromises();

    expect(wrapper.find('.route-planner').exists()).toBe(true);
    expect(wrapper.find('.place-sheet').exists()).toBe(false);
    expect(wrapper.text()).toContain(fr.routing.idleCenterHint);
    expect(wrapper.findAll('.route-origin-btn')).toHaveLength(1);
    expect(mockCalculateRoute).not.toHaveBeenCalled();
    expect(mapStub.props('routeOriginMode')).toBe('center');

    await wrapper.find('.route-origin-btn').trigger('click');
    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);
    expect(mockCalculateRoute.mock.calls[0][0]).toMatchObject({
      from: center,
      to: { lat: lyon.lat, lon: lyon.lon },
      profile: 'car',
      alternatives: 2,
    });
    expect(mockCalculateRoute.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    await flushPromises();

    expect(wrapper.findAll('.route-option')).toHaveLength(2);
    expect(wrapper.text()).toContain('17,4 km');
    expect(wrapper.text()).toContain('10,6 km');
    expect(mapStub.props('routes')).toEqual([primaryRoute, alternateRoute]);
    expect(mapStub.props('selectedRouteId')).toBe('primary');

    await wrapper.findAll('.route-option')[1].trigger('click');
    expect(mapStub.props('selectedRouteId')).toBe('alternate-1');
    expect(wrapper.findAll('.route-option')[1].classes()).toContain('selected');

    mockCalculateRoute.mockResolvedValue([
      { ...primaryRoute, profile: 'bicycle', distanceMeters: 6222, durationSeconds: 1334 },
    ]);
    await wrapper.findAll('.route-profile-btn')[2].trigger('click');
    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(mockCalculateRoute.mock.calls[1][0].profile).toBe('bicycle');
    await flushPromises();

    expect(wrapper.findAll('.route-option')).toHaveLength(1);
    expect(wrapper.find('.route-option').text()).toContain('6,2 km');
    expect(wrapper.find('.route-option').text()).toContain('22 min');

    await wrapper
      .find(`button[aria-label="${fr.routing.closeAriaLabel}"]`)
      .trigger('click');
    await flushPromises();

    expect(wrapper.find('.route-planner').exists()).toBe(false);
    expect(wrapper.find('.place-sheet').exists()).toBe(true);
    expect(mapStub.props('routes')).toEqual([]);
    expect(mapStub.props('selectedRouteId')).toBeNull();
  });

  it('transmet les options d’évitement, recalcule à chaque bascule et les filtre selon le profil', async () => {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue([primaryRoute, alternateRoute]);
    const wrapper = mountMapView();

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await flushPromises();

    expect(wrapper.findAll('.route-avoid-btn')).toHaveLength(3);
    expect(mockCalculateRoute).not.toHaveBeenCalled();

    await wrapper.find('.route-origin-btn').trigger('click');
    await flushPromises();
    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);
    expect(mockCalculateRoute.mock.calls[0][0].avoid).toEqual({
      avoidHighways: false,
      avoidTolls: false,
      avoidFerries: false,
    });

    await wrapper.find('.route-avoid-btn[data-avoid="avoidHighways"]').trigger('click');
    await flushPromises();
    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(mockCalculateRoute.mock.calls[1][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: false,
      avoidFerries: false,
    });
    expect(
      wrapper.find('.route-avoid-btn[data-avoid="avoidHighways"]').attributes('aria-pressed'),
    ).toBe('true');

    await wrapper.find('.route-avoid-btn[data-avoid="avoidFerries"]').trigger('click');
    await flushPromises();
    expect(mockCalculateRoute).toHaveBeenCalledTimes(3);
    expect(mockCalculateRoute.mock.calls[2][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: false,
      avoidFerries: true,
    });

    await wrapper.findAll('.route-profile-btn')[2].trigger('click');
    await flushPromises();
    const avoidButtons = wrapper.findAll('.route-avoid-btn');
    expect(avoidButtons).toHaveLength(1);
    expect(avoidButtons[0].attributes('data-avoid')).toBe('avoidFerries');
    expect(avoidButtons[0].attributes('aria-pressed')).toBe('true');
    expect(mockCalculateRoute).toHaveBeenCalledTimes(4);
    expect(mockCalculateRoute.mock.calls[3][0]).toMatchObject({
      profile: 'bicycle',
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: true },
    });

    await wrapper.findAll('.route-profile-btn')[0].trigger('click');
    await flushPromises();
    expect(wrapper.findAll('.route-avoid-btn')).toHaveLength(3);
    expect(
      wrapper.find('.route-avoid-btn[data-avoid="avoidHighways"]').attributes('aria-pressed'),
    ).toBe('true');
    expect(
      wrapper.find('.route-avoid-btn[data-avoid="avoidFerries"]').attributes('aria-pressed'),
    ).toBe('true');
  });

  it('avec GPS, calcule immédiatement depuis « Ma position » puis bascule vers « Partir d’ici »', async () => {
    useMapState().setUserLocation({ lat: 48.8566, lon: 2.3522 });
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue([primaryRoute]);
    const wrapper = mountMapView();
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);
    expect(mockCalculateRoute.mock.calls[0][0]).toMatchObject({
      from: { lat: 48.8566, lon: 2.3522 },
      to: { lat: lyon.lat, lon: lyon.lon },
    });
    await flushPromises();

    const originButtons = wrapper.findAll('.route-origin-btn');
    expect(originButtons).toHaveLength(2);
    expect(originButtons[0].attributes('aria-pressed')).toBe('true');
    expect(originButtons[1].attributes('aria-pressed')).toBe('false');
    expect(mapStub.props('routeOriginMode')).toBe('user');

    await originButtons[1].trigger('click');
    await flushPromises();
    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(mockCalculateRoute.mock.calls[1][0].from).toEqual(
      useMapState().viewport.value.center,
    );
    expect(mapStub.props('routeOriginMode')).toBe('center');
  });

  it('affiche une erreur de routage et permet de réessayer depuis le panneau', async () => {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute
      .mockRejectedValueOnce(new RoutingApiError(fr.routing.errorServer, 'server', 502))
      .mockResolvedValueOnce([primaryRoute]);
    const wrapper = mountMapView();

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await wrapper.find('.route-origin-btn').trigger('click');
    await flushPromises();

    expect(wrapper.find('.route-planner [role="alert"]').text()).toContain(
      fr.routing.errorServer,
    );
    expect(wrapper.find('.route-planner .route-retry').exists()).toBe(true);

    await wrapper.find('.route-planner .route-retry').trigger('click');
    await flushPromises();

    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('.route-option')).toHaveLength(1);
    expect(wrapper.find('.route-planner [role="alert"]').exists()).toBe(false);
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
