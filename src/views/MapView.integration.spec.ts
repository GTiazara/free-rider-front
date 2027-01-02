import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { IonicVue } from '@ionic/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fr } from '@/i18n/fr';
import type {
  GeocodingPlace,
  GeolocationOutcome,
  GeolocationSample,
  GeolocationWatchError,
} from '@/types/geo';
import type { RouteOption, RouteStep } from '@/types/routing';
import { GeocodingApiError } from '@/services/geocoding';
import { createNavigationStorage } from '@/services/navigationStorage';
import { RoutingApiError } from '@/services/routing';
import {
  NAVIGATION_PRESENTATION_STORAGE_KEY,
  resolveNavigationPitch,
} from '@/utils/navigationPresentation';
import {
  createMusicPlayer,
  setMusicPlayerForTests,
  type MusicPlayer,
} from '@/composables/useMusicPlayer';
import { useMapState } from '@/composables/useMapState';
import { MemoryMusicRepository } from '@/services/music/musicRepository';
import { createMusicSessionStorage } from '@/services/music/musicSessionStorage';
import { FakeAudioEngine } from '@/services/music/testing';
import type { MusicTrack } from '@/types/music';
import MapView from './MapView.vue';

const mockFlyTo = vi.fn();
const mockZoomIn = vi.fn();
const mockZoomOut = vi.fn();
const mockResetNorth = vi.fn();
const mockReloadStyle = vi.fn();
const mockResize = vi.fn();
const mockFitPoiResults = vi.fn(() => true);
const mockRecenterNavigation = vi.fn();

const mockSearch = vi.fn();
const mockGetCurrentPosition = vi.fn<() => Promise<GeolocationOutcome>>();
const mockCalculateRoute = vi.fn();
const mockWatchPosition = vi.fn();
const mockWatchRemove = vi.fn();
const mockVoiceSpeak = vi.fn();
const mockVoiceCancel = vi.fn();
const mockWakeAcquire = vi.fn();
const mockWakeRelease = vi.fn();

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
      'routePaddingRight',
      'navigationActive',
      'navigationPosition',
      'navigationHeading',
      'navigationSpeedMetersPerSecond',
      'navigationProgressSegmentIndex',
      'navigationSnappedPoint',
      'navigationMarkerStyle',
      'navigationZoom',
      'navigationPitch',
      'navigationPadding',
      'poiResults',
    ],
    emits: [
      'statusChange',
      'viewportChange',
      'bearingChange',
      'navigationFollowChange',
      'poiSelect',
    ],
    template: '<div class="stub-map-canvas" />',
    setup(_props: unknown, { expose }: { expose: (exposed: Record<string, unknown>) => void }) {
      expose({
        flyTo: mockFlyTo,
        zoomIn: mockZoomIn,
        zoomOut: mockZoomOut,
        resetNorth: mockResetNorth,
        reloadStyle: mockReloadStyle,
        resize: mockResize,
        fitPoiResults: mockFitPoiResults,
        recenterNavigation: mockRecenterNavigation,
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
    watchPosition: mockWatchPosition,
  }),
}));

vi.mock('@/services/voiceGuidance', () => ({
  createVoiceGuidance: () => ({
    supported: true,
    speak: mockVoiceSpeak,
    cancel: mockVoiceCancel,
  }),
}));

vi.mock('@/services/screenWakeLock', () => ({
  createScreenWakeLock: () => ({
    supported: true,
    acquire: mockWakeAcquire,
    release: mockWakeRelease,
    dispose: vi.fn(),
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

const limitedStep: RouteStep = {
  index: 0,
  instruction: 'Continuez tout droit en direction de Lyon',
  verbalInstruction: 'Continuez tout droit en direction de Lyon',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometryIndex: 0,
  endGeometryIndex: 1,
  streetNames: [],
  maneuverType: 1,
  roundaboutExitCount: null,
  lanes: [],
  speedLimitKmh: 50,
};

const limitedRoute: RouteOption = {
  ...primaryRoute,
  id: 'limited',
  steps: [limitedStep],
};

function pointOnPrimaryRoute(fraction: number) {
  const start = primaryRoute.geometry[0];
  return {
    lat: start.lat + (lyon.lat - start.lat) * fraction,
    lon: start.lon + (lyon.lon - start.lon) * fraction,
  };
}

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

const musicTrack: MusicTrack = {
  id: 'track-map',
  fingerprint: 'balade.wav::3::1',
  title: 'Balade nocturne',
  artist: 'Artiste test',
  album: '',
  durationSeconds: 4,
  artworkDataUrl: null,
  fileName: 'balade.wav',
  mimeType: 'audio/wav',
  fileSize: 3,
  importedAt: 1,
};

let musicPlayer: MusicPlayer | null = null;

async function createTestMusicPlayer() {
  const repository = new MemoryMusicRepository();
  await repository.save({
    track: musicTrack,
    audio: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }),
  });
  const engine = new FakeAudioEngine({ durationSeconds: 4 });
  const player = createMusicPlayer({
    engine,
    repository,
    sessionStorage: createMusicSessionStorage({ storage: null }),
    createObjectURL: () => 'blob:map-music',
    revokeObjectURL: () => {},
  });
  await player.init();
  setMusicPlayerForTests(player);
  musicPlayer = player;
  return { player, engine };
}

describe('MapView (intégration)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.localStorage.clear();
    const state = useMapState();
    state.setMapStatus('ready');
    state.setGpsState('idle');
    state.setNetworkOnline(true);
    state.setSelectedPlace(null);
    state.setUserLocation(null);
    state.clearPoiResults();
    mockFitPoiResults.mockReturnValue(true);
    mockWatchPosition.mockImplementation(() => ({ remove: mockWatchRemove }));
  });

  afterEach(() => {
    musicPlayer?.dispose();
    musicPlayer = null;
    setMusicPlayerForTests(null);
    window.localStorage.clear();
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

  it('bascule le trafic dans le panneau et transmet traffic selon le profil', async () => {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue([primaryRoute, alternateRoute]);
    const wrapper = mountMapView();

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await flushPromises();
    await wrapper.find('.route-origin-btn').trigger('click');
    await flushPromises();

    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);
    expect(mockCalculateRoute.mock.calls[0][0].traffic).toBe(false);
    expect(wrapper.find('.route-traffic-btn').attributes('aria-pressed')).toBe('false');

    await wrapper.find('.route-traffic-btn').trigger('click');
    await flushPromises();
    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(mockCalculateRoute.mock.calls[1][0].traffic).toBe(true);
    expect(wrapper.find('.route-traffic-btn').attributes('aria-pressed')).toBe('true');

    await wrapper.findAll('.route-profile-btn')[3].trigger('click');
    await flushPromises();
    expect(wrapper.find('.route-traffic-btn').exists()).toBe(false);
    expect(mockCalculateRoute.mock.calls[2][0]).toMatchObject({
      profile: 'pedestrian',
      traffic: false,
    });
  });

  async function startNavigation(
    wrapper: VueWrapper,
    routes: RouteOption[] = [primaryRoute, alternateRoute],
  ) {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue(routes);
    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await flushPromises();
    await wrapper.find('.route-origin-btn').trigger('click');
    await flushPromises();
    await wrapper.find('.route-start-btn').trigger('click');
    await flushPromises();
  }

  it('démarre la navigation, masque les overlays, suit la progression et s’arrête à l’arrivée', async () => {
    const wrapper = mountMapView();
    expect(mockWatchPosition).not.toHaveBeenCalled();

    await startNavigation(wrapper);
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    expect(mockWatchPosition).toHaveBeenCalledTimes(1);
    expect(mockWakeAcquire).toHaveBeenCalledTimes(1);
    expect(mockWakeRelease).not.toHaveBeenCalled();
    expect(mapStub.props('navigationActive')).toBe(true);
    expect(mapStub.props('routes')).toEqual([primaryRoute]);
    expect(mapStub.props('selectedRouteId')).toBe('primary');
    expect(mapStub.props('routeOriginMode')).toBe('user');
    expect(wrapper.find('.top-hud').exists()).toBe(false);
    expect(wrapper.find('.map-dock').exists()).toBe(false);
    expect(wrapper.find('.place-anchor').exists()).toBe(false);
    expect(wrapper.find('.route-planner').exists()).toBe(false);
    expect(wrapper.find('.nav-instruction-anchor').exists()).toBe(true);
    expect(wrapper.find('.nav-panel-anchor').exists()).toBe(true);
    expect(wrapper.find('.nav-panel').text()).toContain('Lyon');
    expect(wrapper.find('.nav-panel').text()).toContain(fr.navigation.destinationLabel);
    expect(wrapper.find('.nav-dial-toggle').attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.nav-dial-panel').isVisible()).toBe(false);
    expect(mockVoiceSpeak).toHaveBeenCalledWith(
      fr.navigation.fallbackVerbalInstruction,
      expect.objectContaining({ interrupt: true, onDone: expect.any(Function) }),
    );

    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    onSample({ lat: 45.78, lon: 4.84, accuracy: 5, heading: 90, speed: 10, timestamp: 1 });
    await flushPromises();

    expect(mapStub.props('navigationPosition')).toEqual({ lat: 45.78, lon: 4.84 });
    expect(mapStub.props('navigationHeading')).toBe(90);
    expect(wrapper.find('.nav-panel-anchor .nav-speed-cluster .nav-speed').text()).toBe(
      '36 km/h',
    );
    expect(wrapper.find('.nav-summary .nav-speed').exists()).toBe(false);
    expect(wrapper.find('.nav-arrived').exists()).toBe(false);

    await wrapper.find('.nav-voice-btn').trigger('click');
    expect(mockVoiceCancel).toHaveBeenCalled();

    // ~2,5 km en ~7 s : sous le garde-fou amont (500 m/s) mais incohérent avec la
    // prédiction, le premier relevé est mémorisé comme candidat sans téléporter la
    // position (pas d'arrivée prématurée sur un saut isolé).
    onSample({ lat: lyon.lat, lon: lyon.lon, accuracy: 5, heading: 0, speed: 0, timestamp: 7000 });
    await flushPromises();
    expect(wrapper.find('.nav-arrived').exists()).toBe(false);

    // Relevé suivant cohérent au même endroit, après un délai compatible avec le
    // garde-fou de déplacement (500 m/s) : le réalignement est confirmé et
    // l'arrivée est détectée.
    onSample({ lat: lyon.lat, lon: lyon.lon, accuracy: 5, heading: 0, speed: 0, timestamp: 13000 });
    await flushPromises();
    expect(wrapper.find('.nav-arrived').exists()).toBe(true);
    expect(wrapper.find('.nav-arrived').text()).toContain(fr.navigation.arrivedTitle);
    expect(mockWatchRemove).toHaveBeenCalledTimes(1);
    expect(mockWakeRelease).toHaveBeenCalledTimes(1);

    await wrapper.find('.nav-finish-btn').trigger('click');
    await flushPromises();
    expect(wrapper.find('.nav-instruction-anchor').exists()).toBe(false);
    expect(wrapper.find('.nav-panel-anchor').exists()).toBe(false);
    expect(mapStub.props('navigationActive')).toBe(false);
    expect(wrapper.find('.top-hud').exists()).toBe(true);
    expect(wrapper.find('.place-anchor').exists()).toBe(true);
    expect(wrapper.find('.route-planner').exists()).toBe(true);
  });

  it('charge, applique et enregistre les préférences de marqueur et de perspective', async () => {
    window.localStorage.setItem(
      NAVIGATION_PRESENTATION_STORAGE_KEY,
      JSON.stringify({ markerStyle: 'cyclist', perspectiveMode: '2d' }),
    );
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    expect(mapStub.props('navigationMarkerStyle')).toBe('cyclist');
    expect(mapStub.props('navigationPitch')).toBe(0);

    await wrapper.find('.nav-dial-toggle').trigger('click');
    const select = wrapper.find('.nav-presentation-field select');
    expect((select.element as HTMLSelectElement).value).toBe('cyclist');
    const toggle = wrapper.find('.nav-perspective-toggle');
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(toggle.text()).toBe(fr.navigation.perspective2d);

    await select.setValue('pedestrian');
    await flushPromises();
    expect(mapStub.props('navigationMarkerStyle')).toBe('pedestrian');
    expect(JSON.parse(window.localStorage.getItem(NAVIGATION_PRESENTATION_STORAGE_KEY) ?? '{}')).toEqual({
      markerStyle: 'pedestrian',
      perspectiveMode: '2d',
    });

    await toggle.trigger('click');
    await flushPromises();
    expect(mapStub.props('navigationPitch')).toBe(resolveNavigationPitch(null, '3d'));
    expect(toggle.attributes('aria-pressed')).toBe('true');
    expect(toggle.text()).toBe(fr.navigation.perspective3d);
    expect(JSON.parse(window.localStorage.getItem(NAVIGATION_PRESENTATION_STORAGE_KEY) ?? '{}')).toEqual({
      markerStyle: 'pedestrian',
      perspectiveMode: '3d',
    });
    wrapper.unmount();
  });

  it('transmet la progression projetée et adapte le pitch à la vitesse, avec remise à zéro en 2D', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });
    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;

    onSample({
      ...primaryRoute.geometry[0],
      accuracy: 5,
      heading: 200,
      speed: 10,
      timestamp: 1,
    });
    await flushPromises();
    expect(mapStub.props('navigationProgressSegmentIndex')).toBe(0);
    const firstSnapped = mapStub.props('navigationSnappedPoint');
    expect(firstSnapped).not.toBeNull();
    const firstSpeed = mapStub.props('navigationSpeedMetersPerSecond');
    expect(mapStub.props('navigationPitch')).toBe(resolveNavigationPitch(firstSpeed, '3d'));

    // Déplacement réaliste (~50 m en 5 s) pour rester sous le garde-fou de
    // plausibilité GPS tout en avançant sur la géométrie.
    onSample({
      ...pointOnPrimaryRoute(0.02),
      accuracy: 5,
      heading: 200,
      speed: 20,
      timestamp: 5000,
    });
    await flushPromises();
    expect(mapStub.props('navigationProgressSegmentIndex')).toBe(0);
    expect(mapStub.props('navigationSnappedPoint')).not.toEqual(firstSnapped);
    const secondSpeed = mapStub.props('navigationSpeedMetersPerSecond');
    const secondPitch = mapStub.props('navigationPitch');
    expect(secondPitch).toBe(resolveNavigationPitch(secondSpeed, '3d'));
    expect(secondPitch).toBeGreaterThan(resolveNavigationPitch(firstSpeed, '3d'));
    expect(secondPitch).toBeLessThanOrEqual(58);

    await wrapper.find('.nav-dial-toggle').trigger('click');
    await wrapper.find('.nav-perspective-toggle').trigger('click');
    await flushPromises();
    expect(mapStub.props('navigationPitch')).toBe(0);

    await wrapper.find('.nav-perspective-toggle').trigger('click');
    await flushPromises();
    expect(mapStub.props('navigationPitch')).toBe(resolveNavigationPitch(secondSpeed, '3d'));
    wrapper.unmount();
  });

  it('affiche le bouton Recentrer quand le suivi est suspendu puis recentre et masque le bouton', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    expect(wrapper.find('.nav-recenter-anchor').exists()).toBe(false);

    mapStub.vm.$emit('navigationFollowChange', false);
    await flushPromises();
    const button = wrapper.find('.nav-recenter-btn');
    expect(button.exists()).toBe(true);
    expect(button.text()).toContain(fr.navigation.recenter);
    expect(button.attributes('aria-label')).toBe(fr.navigation.recenterAriaLabel);

    await button.trigger('click');
    await flushPromises();
    expect(mockRecenterNavigation).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.nav-recenter-anchor').exists()).toBe(false);

    // Un redémarrage de navigation réinitialise le suivi.
    mapStub.vm.$emit('navigationFollowChange', false);
    await flushPromises();
    expect(wrapper.find('.nav-recenter-btn').exists()).toBe(true);
    await wrapper.find('.nav-dial-toggle').trigger('click');
    await flushPromises();
    expect(wrapper.find('.nav-dial-panel').isVisible()).toBe(true);
    expect(wrapper.find('.nav-stop-btn').isVisible()).toBe(true);
    await wrapper.find('.nav-stop-btn').trigger('click');
    await flushPromises();
    expect(wrapper.find('.nav-recenter-btn').exists()).toBe(false);
  });

  it('recalcule automatiquement hors itinéraire et affiche le nouvel itinéraire', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);

    const rerouted: RouteOption = {
      ...primaryRoute,
      id: 'rerouted',
      geometry: [
        { lat: 45.775, lon: 4.845 },
        { lat: lyon.lat, lon: lyon.lon },
      ],
    };
    mockCalculateRoute.mockResolvedValueOnce([rerouted]);

    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    const far = { lat: 45.79, lon: 4.87 };
    onSample({ ...far, accuracy: 5, heading: 0, speed: 10, timestamp: 1 });
    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);

    onSample({ ...far, lat: far.lat + 0.0001, accuracy: 5, heading: 0, speed: 10, timestamp: 2 });
    await flushPromises();

    expect(mockCalculateRoute).toHaveBeenCalledTimes(2);
    expect(mockCalculateRoute.mock.calls[1][0]).toMatchObject({
      from: { lat: expect.closeTo(far.lat + 0.0001, 3), lon: far.lon },
      to: { lat: lyon.lat, lon: lyon.lon },
      profile: 'car',
      alternatives: 0,
      traffic: false,
    });
    const reroutedMapStub = wrapper.findComponent({ name: 'MapCanvas' });
    expect(reroutedMapStub.props('routes')).toEqual([rerouted]);
    expect(wrapper.find('.nav-notice-info').text()).toContain(fr.navigation.rerouted);

    // Le suivi repart sur la nouvelle géométrie : la projection et la portion
    // parcourue sont recalculées sans conserver l'ancien point.
    const newRouteStart = rerouted.geometry[0];
    const newRouteMid = {
      lat: newRouteStart.lat + (lyon.lat - newRouteStart.lat) * 0.1,
      lon: newRouteStart.lon + (lyon.lon - newRouteStart.lon) * 0.1,
    };
    onSample({ ...newRouteStart, accuracy: 5, heading: 200, speed: 10, timestamp: 10_000 });
    onSample({ ...newRouteMid, accuracy: 5, heading: 200, speed: 10, timestamp: 20_000 });
    await flushPromises();
    expect(reroutedMapStub.props('navigationProgressSegmentIndex')).toBe(0);
    const snappedAfterReroute = reroutedMapStub.props('navigationSnappedPoint') as {
      lat: number;
      lon: number;
    } | null;
    expect(snappedAfterReroute).not.toBeNull();
    expect(snappedAfterReroute!.lat).toBeCloseTo(newRouteMid.lat, 2);
    expect(snappedAfterReroute!.lon).toBeCloseTo(newRouteMid.lon, 2);
    expect(mockVoiceSpeak).toHaveBeenCalledWith(
      expect.stringContaining(fr.navigation.voice.rerouted),
      expect.objectContaining({ interrupt: true, onDone: expect.any(Function) }),
    );
  });

  it('affiche le refus GPS pendant la navigation et permet de réessayer', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    const onError = mockWatchPosition.mock.calls[0][1] as (error: GeolocationWatchError) => void;
    onError('denied');
    await flushPromises();

    expect(wrapper.find('.nav-gps-error').text()).toContain(fr.navigation.gpsDenied);
    // Sans position valide, aucune portion parcourue n'est inventée et les
    // préférences restent appliquées sans perturber le guidage.
    expect(mapStub.props('navigationProgressSegmentIndex')).toBeNull();
    expect(mapStub.props('navigationSnappedPoint')).toBeNull();
    expect(mapStub.props('navigationMarkerStyle')).toBe('classic');
    expect(mapStub.props('navigationPitch')).toBe(resolveNavigationPitch(null, '3d'));
    await wrapper.find('.nav-retry-gps-btn').trigger('click');
    expect(mockWatchPosition).toHaveBeenCalledTimes(2);
    expect(mockWatchRemove).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.nav-gps-error').exists()).toBe(false);
    expect(wrapper.find('.nav-panel').text()).toContain(fr.navigation.stop);
  });

  it('restaure la navigation et le contexte de routage après un rafraîchissement de page', async () => {
    const storage = createNavigationStorage({ throttleMs: 0 });
    storage.save(
      {
        status: 'navigating',
        route: limitedRoute,
        destination: {
          id: 'photon:N:1',
          label: 'Lyon',
          subtitle: 'Auvergne-Rhône-Alpes, France',
          coords: { lat: lyon.lat, lon: lyon.lon },
        },
        context: {
          profile: 'motorcycle',
          avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
          traffic: true,
        },
        position: { lat: 45.78, lon: 4.84 },
        heading: 120,
        speedMetersPerSecond: 15,
        accuracyMeters: 6,
        voiceEnabled: false,
        rerouteCount: 0,
      },
      Date.now(),
    );

    const wrapper = mountMapView();
    await flushPromises();
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    expect(mockWatchPosition).toHaveBeenCalledTimes(1);
    expect(mockWakeAcquire).toHaveBeenCalledTimes(1);
    expect(mapStub.props('navigationActive')).toBe(true);
    expect(mapStub.props('navigationPosition')).toEqual({ lat: 45.78, lon: 4.84 });
    expect(mapStub.props('navigationHeading')).toBe(120);
    expect(mapStub.props('navigationSpeedMetersPerSecond')).toBe(15);
    const displayedRoutes = mapStub.props('routes') as RouteOption[];
    expect(displayedRoutes).toHaveLength(1);
    expect(displayedRoutes[0].id).toBe('limited');
    expect(displayedRoutes[0].steps?.[0].speedLimitKmh).toBe(50);
    expect(mapStub.props('selectedRouteId')).toBe('limited');
    expect(wrapper.find('.top-hud').exists()).toBe(false);
    expect(wrapper.find('.nav-panel').text()).toContain('Lyon');
    expect(wrapper.find('.nav-instruction-anchor').exists()).toBe(true);
    expect(wrapper.find('.nav-voice-btn').attributes('aria-pressed')).toBe('false');

    // Le contexte restauré (profil moto, évitement autoroutes, trafic) est réappliqué
    // au planificateur et transmis au recalcul automatique.
    mockCalculateRoute.mockResolvedValue([limitedRoute]);
    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    const base = Date.now();
    const far = { lat: 45.79, lon: 4.87 };
    onSample({ ...far, accuracy: 5, heading: 0, speed: 10, timestamp: base });
    onSample({ ...far, accuracy: 5, heading: 0, speed: 10, timestamp: base + 1000 });
    await flushPromises();

    expect(mockCalculateRoute).toHaveBeenCalledTimes(1);
    expect(mockCalculateRoute.mock.calls[0][0]).toMatchObject({
      from: far,
      to: { lat: lyon.lat, lon: lyon.lon },
      profile: 'motorcycle',
      alternatives: 0,
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
      traffic: true,
    });
    wrapper.unmount();
  });

  it('affiche la limitation de vitesse et l’alerte de survitesse pendant le guidage', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper, [limitedRoute, alternateRoute]);
    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    const base = Date.now();

    onSample({
      ...primaryRoute.geometry[0],
      accuracy: 5,
      heading: 90,
      speed: 10,
      timestamp: base,
    });
    await flushPromises();
    const cluster = wrapper.find('.nav-panel-anchor .nav-speed-cluster');
    expect(cluster.exists()).toBe(true);
    expect(cluster.find('.nav-speed').text()).toBe('36 km/h');
    expect(cluster.find('.nav-speed-limit').text()).toContain(
      `${fr.navigation.speedLimitShort} 50 ${fr.navigation.speedUnit}`,
    );
    expect(wrapper.find('.nav-summary .nav-speed-limit').exists()).toBe(false);
    expect(wrapper.find('.nav-speed-limit').classes()).not.toContain('nav-speed-limit--exceeded');
    expect(wrapper.find('.nav-overspeed').exists()).toBe(false);

    // 72 km/h pour une limite de 50 km/h : alerte de survitesse.
    onSample({
      ...pointOnPrimaryRoute(0.05),
      accuracy: 5,
      heading: 200,
      speed: 20,
      timestamp: base + 1000,
    });
    await flushPromises();
    expect(wrapper.find('.nav-speed').text()).toBe('72 km/h');
    expect(wrapper.find('.nav-speed-limit').classes()).toContain('nav-speed-limit--exceeded');
    const alert = wrapper.find('.nav-overspeed');
    expect(alert.exists()).toBe(true);
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toBe(
      fr.navigation.overspeedWarning.replace('{speed}', '72').replace('{limit}', '50'),
    );

    // 54 km/h : dans la tolérance de 5 km/h, l'alerte disparaît.
    onSample({
      ...pointOnPrimaryRoute(0.06),
      accuracy: 5,
      heading: 200,
      speed: 15,
      timestamp: base + 2000,
    });
    await flushPromises();
    expect(wrapper.find('.nav-speed').text()).toBe('54 km/h');
    expect(wrapper.find('.nav-overspeed').exists()).toBe(false);
    expect(wrapper.find('.nav-speed-limit').classes()).not.toContain('nav-speed-limit--exceeded');
    wrapper.unmount();
  });

  it('affiche le signal GPS obsolète pendant la navigation puis le masque au relevé suivant', async () => {
    const wrapper = mountMapView();
    await startNavigation(wrapper);

    await vi.advanceTimersByTimeAsync(11_999);
    await flushPromises();
    expect(wrapper.find('.nav-gps-stale').exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();
    expect(wrapper.find('.nav-gps-stale').text()).toContain(fr.navigation.gpsStale);
    expect(wrapper.find('.nav-notice-info').exists()).toBe(false);

    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    onSample({
      ...primaryRoute.geometry[0],
      accuracy: 5,
      heading: 90,
      speed: 10,
      timestamp: Date.now(),
    });
    await flushPromises();
    expect(wrapper.find('.nav-gps-stale').exists()).toBe(false);
    expect(wrapper.find('.nav-speed').text()).toBe('36 km/h');
    wrapper.unmount();
  });

  it('simule la navigation en temps réel et relaie le changement de vitesse ×1…×10', async () => {
    mockSearch.mockResolvedValue([lyon]);
    mockCalculateRoute.mockResolvedValue([limitedRoute, alternateRoute]);
    const wrapper = mountMapView();

    await selectLyon(wrapper);
    await wrapper.find('.place-sheet .btn-primary').trigger('click');
    await flushPromises();
    await wrapper.find('.route-origin-btn').trigger('click');
    await flushPromises();
    const simulateButton = wrapper.find('.route-simulate-btn');
    expect(simulateButton.exists()).toBe(true);
    await simulateButton.trigger('click');
    await flushPromises();

    const simulationMapStub = wrapper.findComponent({ name: 'MapCanvas' });
    expect(mockWatchPosition).not.toHaveBeenCalled();
    expect(mockWakeAcquire).toHaveBeenCalledTimes(1);
    const notice = wrapper.find('.nav-simulation');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain(fr.navigation.simulation.active);
    const select = wrapper.find('.nav-simulation-scale');
    expect(select.exists()).toBe(true);
    expect((select.element as HTMLSelectElement).value).toBe('1');

    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();
    const readSpeed = () => {
      const match = /(\d+)\s*km\/h/.exec(wrapper.find('.nav-speed').text());
      return match ? Number(match[1]) : 0;
    };
    // ×1 : après 1 s réelle, la voiture accélère depuis l'arrêt (~9 km/h).
    expect(readSpeed()).toBeGreaterThan(0);
    expect(readSpeed()).toBeLessThanOrEqual(15);
    expect(simulationMapStub.props('navigationProgressSegmentIndex')).toBe(0);
    const initialSimulationSnap = simulationMapStub.props('navigationSnappedPoint');
    expect(initialSimulationSnap).not.toBeNull();
    const initialSimulationSpeed = simulationMapStub.props('navigationSpeedMetersPerSecond');
    expect(simulationMapStub.props('navigationPitch')).toBe(
      resolveNavigationPitch(initialSimulationSpeed, '3d'),
    );

    // Passage en ×10 : la vitesse simulée atteint rapidement la limitation (50 km/h).
    await select.setValue('10');
    await flushPromises();
    expect((wrapper.find('.nav-simulation-scale').element as HTMLSelectElement).value).toBe('10');
    await vi.advanceTimersByTimeAsync(400);
    await flushPromises();
    expect(readSpeed()).toBeGreaterThan(30);
    expect(readSpeed()).toBeLessThanOrEqual(50);
    expect(simulationMapStub.props('navigationSnappedPoint')).not.toEqual(initialSimulationSnap);
    const acceleratedSpeed = simulationMapStub.props('navigationSpeedMetersPerSecond');
    expect(simulationMapStub.props('navigationPitch')).toBe(
      resolveNavigationPitch(acceleratedSpeed, '3d'),
    );
    expect(simulationMapStub.props('navigationPitch')).toBeGreaterThan(
      resolveNavigationPitch(initialSimulationSpeed, '3d'),
    );

    wrapper.unmount();
  });

  it('affiche les stations-service comme repères, sélectionne un repère puis propose l’itinéraire', async () => {
    const state = useMapState();
    const origin = { lat: 45.764, lon: 4.8357 };
    const parc = {
      id: 'photon:N:100',
      name: 'Station service du Parc',
      subtitle: 'Lyon, France',
      lat: 45.7642,
      lon: 4.8359,
      type: 'fuel',
      category: 'fuel' as const,
      distanceMeters: 27,
      place: {
        id: 'photon:N:100',
        label: 'Station service du Parc',
        subtitle: 'Lyon, France',
        lat: 45.7642,
        lon: 4.8359,
        type: 'fuel',
      },
    };
    const total = {
      id: 'photon:N:200',
      name: 'Station service Total Access',
      subtitle: '10 Avenue Jean Jaurès, Lyon, France',
      lat: 45.7505,
      lon: 4.8505,
      type: 'house',
      category: 'fuel' as const,
      distanceMeters: 1900,
      place: {
        id: 'photon:N:200',
        label: 'Station service Total Access',
        subtitle: '10 Avenue Jean Jaurès, Lyon, France',
        lat: 45.7505,
        lon: 4.8505,
        type: 'house',
      },
    };
    mockCalculateRoute.mockResolvedValue([primaryRoute]);
    state.setPoiResults([parc, total], origin);

    const wrapper = mountMapView();
    await flushPromises();
    const mapStub = wrapper.findComponent({ name: 'MapCanvas' });

    expect(mapStub.props('poiResults')).toMatchObject({
      origin,
      pois: [
        expect.objectContaining({ id: parc.id, name: parc.name }),
        expect.objectContaining({ id: total.id, name: total.name }),
      ],
    });
    expect(mockFitPoiResults).toHaveBeenCalledWith(
      [
        expect.objectContaining({ id: parc.id }),
        expect.objectContaining({ id: total.id }),
      ],
      origin,
      expect.any(Number),
    );
    expect(wrapper.find('.poi-results-banner').text()).toContain('2 stations-service trouvées');

    mapStub.vm.$emit('poiSelect', parc);
    await flushPromises();

    expect(state.selectedPlace.value?.id).toBe(parc.id);
    expect(mockFlyTo).toHaveBeenCalledWith({ lat: parc.lat, lon: parc.lon }, 15);
    const sheet = wrapper.find('.place-sheet');
    expect(sheet.exists()).toBe(true);
    expect(sheet.text()).toContain(parc.name);
    expect(sheet.text()).toContain(parc.subtitle);
    expect(sheet.text()).toContain('Station-service');
    expect(wrapper.find('.route-planner').exists()).toBe(false);

    await sheet.find('.btn-primary').trigger('click');
    await flushPromises();
    const planner = wrapper.find('.route-planner');
    expect(planner.exists()).toBe(true);
    expect(planner.text()).toContain(parc.name);

    // De nouveaux résultats sans la station sélectionnée ferment la fiche et l'itinéraire.
    state.setPoiResults([total], origin);
    await flushPromises();
    expect(state.selectedPlace.value).toBeNull();
    expect(wrapper.find('.place-sheet').exists()).toBe(false);
    expect(wrapper.find('.route-planner').exists()).toBe(false);
    expect(wrapper.find('.poi-results-banner').text()).toContain('1 station-service trouvée');

    await wrapper.find('.poi-results-banner .btn').trigger('click');
    await flushPromises();
    expect(state.poiResults.value).toBeNull();
    expect(mapStub.props('poiResults')).toBeNull();
    expect(wrapper.find('.poi-results-banner').exists()).toBe(false);
    wrapper.unmount();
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

  it('atténue la musique pendant les annonces vocales puis la rétablit', async () => {
    const { player, engine } = await createTestMusicPlayer();
    player.setVolume(0.8);
    await player.play();
    expect(player.isPlaying.value).toBe(true);
    expect(engine.volume).toBeCloseTo(0.8);

    const wrapper = mountMapView();
    await startNavigation(wrapper);

    expect(player.ducking.value).toBe(true);
    expect(engine.volume).toBeCloseTo(0.2);
    const firstCall = mockVoiceSpeak.mock.calls.at(-1);
    expect(firstCall?.[0]).toBe(fr.navigation.fallbackVerbalInstruction);
    const firstOptions = firstCall?.[1] as { onDone?: () => void };
    expect(typeof firstOptions.onDone).toBe('function');
    firstOptions.onDone?.();
    expect(player.ducking.value).toBe(false);
    expect(engine.volume).toBeCloseTo(0.8);

    // Un recalcul déclenche une nouvelle annonce : l'atténuation reprend.
    const onSample = mockWatchPosition.mock.calls[0][0] as (sample: GeolocationSample) => void;
    const far = { lat: 45.79, lon: 4.87 };
    onSample({ ...far, accuracy: 5, heading: 0, speed: 10, timestamp: 1 });
    onSample({ ...far, lat: far.lat + 0.0001, accuracy: 5, heading: 0, speed: 10, timestamp: 2 });
    await flushPromises();
    expect(player.ducking.value).toBe(true);
    expect(engine.volume).toBeCloseTo(0.2);

    // L'arrêt manuel de la navigation lève immédiatement l'atténuation.
    await wrapper.find('.nav-dial-toggle').trigger('click');
    await wrapper.find('.nav-stop-btn').trigger('click');
    await flushPromises();
    expect(player.ducking.value).toBe(false);
    expect(engine.volume).toBeCloseTo(0.8);
    wrapper.unmount();
  });

  it('ne laisse pas la musique atténuée quand la voix est coupée', async () => {
    const { player, engine } = await createTestMusicPlayer();
    player.setVolume(1);
    await player.play();
    const wrapper = mountMapView();
    await startNavigation(wrapper);
    expect(player.ducking.value).toBe(true);
    expect(engine.volume).toBeCloseTo(0.25);

    await wrapper.find('.nav-voice-btn').trigger('click');
    expect(mockVoiceCancel).toHaveBeenCalled();
    expect(player.ducking.value).toBe(false);
    expect(engine.volume).toBeCloseTo(1);
    wrapper.unmount();
  });

  it('ouvre le lecteur musical complet depuis le bouton du HUD', async () => {
    const { player } = await createTestMusicPlayer();
    const wrapper = mountMapView();

    const button = wrapper.find('.music-hud-btn');
    expect(button.exists()).toBe(true);
    expect(button.attributes('aria-label')).toBe(fr.music.openPlayer);
    expect(button.attributes('aria-haspopup')).toBe('dialog');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(button.classes()).not.toContain('music-hud-btn--active');

    await button.trigger('click');
    expect(player.isFullPlayerOpen.value).toBe(true);
    expect(button.attributes('aria-expanded')).toBe('true');

    await player.play();
    await flushPromises();
    expect(button.classes()).toContain('music-hud-btn--active');
    expect(button.find('.music-hud-indicator').exists()).toBe(true);
    wrapper.unmount();
  });
});
