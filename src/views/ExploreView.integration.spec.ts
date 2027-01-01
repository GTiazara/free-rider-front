import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { IonicVue } from '@ionic/vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { useMapState } from '@/composables/useMapState';
import { DATA_SOURCES } from '@/config/dataSources';
import { fr } from '@/i18n/fr';
import { GeocodingApiError } from '@/services/geocoding';
import type { GeolocationOutcome } from '@/types/geo';
import ExploreView from './ExploreView.vue';

const mockSearch = vi.fn();
const mockGetCurrentPosition = vi.fn<() => Promise<GeolocationOutcome>>();

vi.mock('@/services/geocoding', async () => {
  const actual =
    await vi.importActual<typeof import('@/services/geocoding')>('@/services/geocoding');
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
    watchPosition: vi.fn(),
  }),
}));

const LYON = { lat: 45.764, lon: 4.8357 };

const nearStation = {
  id: 'near',
  label: 'Station service du Parc',
  subtitle: 'Lyon, France',
  lat: 45.7642,
  lon: 4.8359,
  type: 'fuel',
};
const midStation = {
  id: 'mid',
  label: 'Station service Total Access',
  subtitle: '10 Avenue Jean Jaurès, Lyon, France',
  lat: 45.7505,
  lon: 4.8505,
  type: 'house',
};
const farStation = {
  id: 'far',
  label: 'Station service E. Leclerc',
  subtitle: 'Villefranche-sur-Saône, France',
  lat: 45.89,
  lon: 4.72,
  type: 'house',
};

let wrapper: VueWrapper | null = null;
let router: Router;

async function mountExplore() {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tabs/explorer', component: ExploreView },
      { path: '/tabs/carte', component: { template: '<div class="carte-stub" />' } },
    ],
  });
  await router.push('/tabs/explorer');
  await router.isReady();
  wrapper = mount(ExploreView, {
    global: {
      plugins: [[IonicVue, { mode: 'ios' }], router],
    },
  });
  await flushPromises();
  return wrapper;
}

function findButton(container: { findAll(selector: string): DOMWrapper<Element>[] }, text: string) {
  const button = container.findAll('button').find(item => item.text().includes(text));
  expect(button, `bouton « ${text} »`).toBeTruthy();
  return button!;
}

function mockGeolocation(outcome: GeolocationOutcome) {
  mockGetCurrentPosition.mockResolvedValue(outcome);
}

describe('ExploreView (intégration)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearch.mockReset();
    mockGetCurrentPosition.mockReset();
    const state = useMapState();
    state.clearPoiResults();
    state.setSelectedPlace(null);
    state.setUserLocation(null);
    state.setGpsState('idle');
    state.setMapStatus('ready');
    state.setNetworkOnline(true);
    state.setViewport({ center: { ...LYON }, zoom: 12, bearing: 0 });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  it('affiche la page sans solliciter le GPS ni le réseau, avec la catégorie active', async () => {
    const view = await mountExplore();

    expect(view.find('h1').text()).toBe(fr.explore.title);
    const chip = view.find('.category-chip');
    expect(chip.text()).toContain(fr.explore.categoryFuel);
    expect(chip.attributes('aria-pressed')).toBe('true');
    expect(view.text()).toContain(fr.explore.useMyLocation);
    expect(view.text()).toContain(fr.explore.useMapCenter);
    expect(view.find('#explore-search-input').exists()).toBe(false);
    expect(view.find('.poi-list').exists()).toBe(false);
    const dataNote = view.find('.explore-data-note');
    expect(dataNote.exists()).toBe(true);
    expect(dataNote.text()).toContain(fr.dataSources.openStreetMapContributors);
    expect(dataNote.text()).toContain(fr.dataSources.photon);
    expect(dataNote.text()).toContain(fr.dataSources.nominatim);
    expect(dataNote.text()).toContain(fr.dataSources.openFreeMap);
    expect(dataNote.text()).toContain(fr.dataSources.openMapTiles);
    const links = dataNote.findAll('a');
    expect(links.map(link => link.attributes('href'))).toEqual([
      DATA_SOURCES.openStreetMapCopyright.url,
      DATA_SOURCES.photon.url,
      DATA_SOURCES.nominatim.url,
      DATA_SOURCES.openFreeMap.url,
      DATA_SOURCES.openMapTiles.url,
      DATA_SOURCES.openStreetMap.url,
    ]);
    expect(links.every(link => link.attributes('target') === '_blank')).toBe(true);
    expect(links.every(link => link.attributes('rel') === 'noopener noreferrer')).toBe(true);
    expect(mockGetCurrentPosition).not.toHaveBeenCalled();
    expect(mockSearch).not.toHaveBeenCalled();
    expect(useMapState().poiResults.value).toBeNull();
  });

  it('localise sur action, publie les stations pour la carte et bascule directement sur Carte', async () => {
    mockGeolocation({ status: 'granted', location: LYON });
    mockSearch.mockResolvedValue([
      farStation,
      midStation,
      { ...midStation, id: 'mid-doublon', type: 'gas' },
      nearStation,
      { ...midStation, id: 'boulangerie', label: 'Boulangerie Martin', lat: 45.7641, lon: 4.8358 },
    ]);
    const view = await mountExplore();

    await findButton(view, fr.explore.useMyLocation).trigger('click');
    await flushPromises();
    await flushPromises();

    expect(mockGetCurrentPosition).toHaveBeenCalledTimes(1);
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch.mock.calls[0][0]).toMatchObject({
      q: 'station service',
      limit: 10,
      near: LYON,
      lang: 'fr',
    });
    const state = useMapState();
    expect(state.userLocation.value).toEqual(LYON);
    expect(state.gpsStatus.value).toBe('granted');
    expect(router.currentRoute.value.path).toBe('/tabs/carte');

    // Aucune liste dans Explorer : les stations sont publiées comme repères de carte.
    expect(view.find('.poi-card').exists()).toBe(false);
    expect(view.find('.poi-list').exists()).toBe(false);
    expect(state.poiResults.value?.origin).toEqual({ ...LYON });
    const pois = state.poiResults.value?.pois ?? [];
    expect(pois.map(poi => poi.id)).toEqual(['near', 'mid']);
    expect(pois[0].name).toBe(nearStation.label);
    expect(pois[0].distanceMeters).toBeGreaterThan(20);
    expect(pois[0].distanceMeters).toBeLessThan(35);
    expect(pois[1].subtitle).toContain('10 Avenue Jean Jaurès');
    expect(view.find('.explore-count').text()).toBe('2 stations-service trouvées');
    expect(view.text()).toContain(fr.explore.resultsOnMapHint);
    expect(view.text()).toContain(fr.explore.aroundMe);

    // En revenant sur Explorer, les résultats restent accessibles via le bouton carte.
    await router.push('/tabs/explorer');
    await flushPromises();
    await findButton(view, fr.explore.showOnMap).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/tabs/carte');
    expect(state.poiResults.value?.pois).toHaveLength(2);
  });

  it('affine par rayon sans requête réseau puis par recherche avec anti-rebond', async () => {
    mockGeolocation({ status: 'granted', location: LYON });
    mockSearch.mockResolvedValue([midStation, nearStation, farStation]);
    const view = await mountExplore();

    await findButton(view, fr.explore.useMyLocation).trigger('click');
    await flushPromises();
    await flushPromises();
    const state = useMapState();
    expect(state.poiResults.value?.pois.map(poi => poi.id)).toEqual(['near', 'mid']);
    expect(mockSearch).toHaveBeenCalledTimes(1);

    const radius = view.find('#explore-radius-select');
    await radius.setValue('20');
    await flushPromises();
    expect(state.poiResults.value?.pois.map(poi => poi.id)).toEqual(['near', 'mid', 'far']);
    expect(mockSearch).toHaveBeenCalledTimes(1);

    const searchInput = view.find('#explore-search-input');
    await searchInput.setValue('leclerc');
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(state.poiResults.value?.pois.map(poi => poi.id)).toEqual(['far']);
    await new Promise(resolve => setTimeout(resolve, 340));
    await flushPromises();
    await flushPromises();

    expect(mockSearch).toHaveBeenCalledTimes(2);
    expect(mockSearch.mock.calls[1][0]).toMatchObject({ q: 'station service leclerc' });
    expect(state.poiResults.value?.pois.map(poi => poi.id)).toEqual(['far']);
    expect(view.find('.explore-count').text()).toBe('1 station-service trouvée');
    expect(router.currentRoute.value.path).toBe('/tabs/carte');
  });

  it('gère le refus GPS, affiche un avertissement et bascule sur le centre de la carte', async () => {
    mockGeolocation({ status: 'denied' });
    mockSearch.mockResolvedValue([nearStation]);
    const view = await mountExplore();
    const state = useMapState();

    await findButton(view, fr.explore.useMyLocation).trigger('click');
    await flushPromises();
    await flushPromises();

    const warning = view.find('.explore-gps-warning');
    expect(warning.exists()).toBe(true);
    expect(warning.text()).toContain(fr.explore.gpsDenied);
    expect(mockSearch).not.toHaveBeenCalled();
    expect(state.gpsStatus.value).toBe('denied');
    expect(state.poiResults.value).toBeNull();
    expect(router.currentRoute.value.path).toBe('/tabs/explorer');

    await findButton(view, fr.explore.useMapCenter).trigger('click');
    await flushPromises();
    await flushPromises();

    expect(mockGetCurrentPosition).toHaveBeenCalledTimes(1);
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch.mock.calls[0][0].near).toEqual(LYON);
    expect(router.currentRoute.value.path).toBe('/tabs/carte');
    expect(state.poiResults.value?.pois.map(poi => poi.id)).toEqual(['near']);
    expect(view.text()).toContain(fr.explore.aroundMap);
    expect(view.find('.explore-gps-warning').exists()).toBe(false);
  });

  it('gère erreur, réessai, absence de résultat et élargissement du rayon', async () => {
    mockGeolocation({ status: 'granted', location: LYON });
    mockSearch.mockRejectedValueOnce(new GeocodingApiError(fr.explore.errors.server, 'server', 502));
    mockSearch.mockResolvedValueOnce([]);
    const view = await mountExplore();
    const state = useMapState();

    await findButton(view, fr.explore.useMyLocation).trigger('click');
    await flushPromises();
    await flushPromises();

    const error = view.find('.explore-error');
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain(fr.explore.errors.server);
    expect(state.poiResults.value).toBeNull();
    expect(router.currentRoute.value.path).toBe('/tabs/explorer');

    await findButton(error, fr.explore.retry).trigger('click');
    await flushPromises();
    await flushPromises();

    const empty = view.find('.explore-empty');
    expect(empty.exists()).toBe(true);
    expect(empty.text()).toContain('Aucune station-service trouvée dans un rayon de 10 km.');
    expect(state.poiResults.value).toBeNull();
    expect(router.currentRoute.value.path).toBe('/tabs/explorer');

    await findButton(empty, fr.explore.widenRadius).trigger('click');
    await flushPromises();
    expect(view.find('.explore-empty').text()).toContain('50 km');
    expect((view.find('#explore-radius-select').element as HTMLSelectElement).value).toBe('50');
  });

  it('signale le mode hors ligne sans bloquer les contrôles puis retire le bandeau', async () => {
    mockGeolocation({ status: 'granted', location: LYON });
    mockSearch.mockResolvedValue([nearStation]);
    const view = await mountExplore();

    await findButton(view, fr.explore.useMyLocation).trigger('click');
    await flushPromises();
    await flushPromises();

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new Event('offline'));
    await flushPromises();

    const offline = view.find('.explore-offline');
    expect(offline.exists()).toBe(true);
    expect(offline.text()).toContain(fr.explore.offlineNotice);
    expect(findButton(view, fr.explore.showOnMap).attributes('disabled')).toBeUndefined();
    expect(view.find('#explore-search-input').attributes('disabled')).toBeUndefined();
    expect(view.find('#explore-radius-select').attributes('disabled')).toBeUndefined();

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(view.find('.explore-offline').exists()).toBe(false);
  });
});
