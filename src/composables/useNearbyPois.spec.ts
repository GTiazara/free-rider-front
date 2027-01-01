import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { fr } from '@/i18n/fr';
import type { GeolocationOutcome } from '@/types/geo';
import { PoiApiError, type PoiClient } from '@/services/pois';
import { useNearbyPois } from './useNearbyPois';

const LYON = { lat: 45.764, lon: 4.8357 };

function station(overrides: Record<string, unknown> = {}) {
  return {
    id: 'photon:N:1',
    label: 'Station service Total Access',
    subtitle: 'Lyon, France',
    lat: 45.7505,
    lon: 4.8505,
    type: 'house',
    ...overrides,
  };
}

const nearStation = station({ id: 'near', lat: 45.7642, lon: 4.8359, label: 'Station service du Parc', type: 'fuel' });
const midStation = station({ id: 'mid', lat: 45.7505, lon: 4.8505 });
const farStation = station({
  id: 'far',
  label: 'Station service E. Leclerc',
  lat: 45.89,
  lon: 4.72,
  type: 'house',
});

function setup(overrides: Partial<Parameters<typeof useNearbyPois>[0]> = {}) {
  const client: PoiClient = { searchNearby: vi.fn().mockResolvedValue([]) };
  const geolocation = {
    getCurrentPosition: vi.fn<() => Promise<GeolocationOutcome>>().mockResolvedValue({
      status: 'granted',
      location: LYON,
    }),
  };
  const onLocationResolved = vi.fn();
  const onLocationFailed = vi.fn();
  const state = useNearbyPois({
    client,
    geolocation,
    getMapCenter: () => LYON,
    debounceMs: 300,
    onLocationResolved,
    onLocationFailed,
    ...overrides,
  });
  return { state, client, geolocation, onLocationResolved, onLocationFailed };
}

describe('useNearbyPois', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ne déclenche aucune requête ni géolocalisation sans action explicite', async () => {
    const { state, client, geolocation } = setup();

    state.setQuery('Total');
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();

    expect(state.status.value).toBe('idle');
    expect(state.results.value).toEqual([]);
    expect(state.origin.value).toBeNull();
    expect(client.searchNearby).not.toHaveBeenCalled();
    expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('localise sur action, dédoublonne, filtre et trie les stations autour du GPS', async () => {
    const { state, client, geolocation, onLocationResolved } = setup();
    vi.mocked(client.searchNearby).mockResolvedValue([
      farStation,
      midStation,
      station({ id: 'mid-doublon', lat: 45.7505, lon: 4.8505, type: 'gas' }),
      nearStation,
      station({ id: 'boulangerie', label: 'Boulangerie Martin', type: 'house', lat: 45.7641, lon: 4.8358 }),
    ]);

    await state.requestLocation();
    await flushPromises();

    expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(onLocationResolved).toHaveBeenCalledWith(LYON);
    expect(state.locationStatus.value).toBe('granted');
    expect(state.originSource.value).toBe('gps');
    expect(state.origin.value).toEqual(LYON);
    expect(client.searchNearby).toHaveBeenCalledWith({
      query: '',
      center: LYON,
      signal: expect.any(AbortSignal),
    });
    expect(state.status.value).toBe('results');
    // Par défaut 10 km : la station lointaine est exclue.
    expect(state.results.value.map(item => item.id)).toEqual(['near', 'mid']);
    expect(state.results.value[0].distanceMeters).toBeLessThan(
      state.results.value[1].distanceMeters,
    );
  });

  it('gère le refus GPS puis le repli autour du centre de la carte', async () => {
    const { state, client, geolocation, onLocationFailed } = setup();
    vi.mocked(geolocation.getCurrentPosition).mockResolvedValue({ status: 'denied' });
    vi.mocked(client.searchNearby).mockResolvedValue([nearStation]);

    await state.requestLocation();
    await flushPromises();

    expect(state.locationStatus.value).toBe('denied');
    expect(state.origin.value).toBeNull();
    expect(state.status.value).toBe('idle');
    expect(onLocationFailed).toHaveBeenCalledWith('denied');
    expect(client.searchNearby).not.toHaveBeenCalled();

    await state.useMapCenter();
    await flushPromises();

    expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(state.origin.value).toEqual(LYON);
    expect(state.originSource.value).toBe('map');
    expect(state.status.value).toBe('results');
    expect(state.results.value).toHaveLength(1);
  });

  it('signale un GPS indisponible sans bloquer le repli carte', async () => {
    const { state, geolocation, onLocationFailed } = setup();
    vi.mocked(geolocation.getCurrentPosition).mockResolvedValue({ status: 'unavailable' });

    await state.requestLocation();
    await flushPromises();

    expect(state.locationStatus.value).toBe('unavailable');
    expect(onLocationFailed).toHaveBeenCalledWith('unavailable');
    expect(state.origin.value).toBeNull();
  });

  it('anti-rebond les saisies, annule la requête précédente et ignore les réponses obsolètes', async () => {
    const { state, client } = setup();
    state.setRadiusKm(50);
    let resolveFirst: (value: unknown[]) => void = () => {};
    let resolveSecond: (value: unknown[]) => void = () => {};
    const firstPromise = new Promise<unknown[]>(resolve => {
      resolveFirst = resolve;
    });
    const secondPromise = new Promise<unknown[]>(resolve => {
      resolveSecond = resolve;
    });
    vi.mocked(client.searchNearby)
      .mockResolvedValueOnce([nearStation])
      .mockReturnValueOnce(firstPromise as never)
      .mockReturnValueOnce(secondPromise as never);

    await state.useMapCenter();
    await flushPromises();
    expect(state.results.value.map(item => item.id)).toEqual(['near']);

    state.setQuery('Total');
    await vi.advanceTimersByTimeAsync(299);
    expect(client.searchNearby).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(client.searchNearby).toHaveBeenCalledTimes(2);
    const firstSignal = vi.mocked(client.searchNearby).mock.calls[1][0].signal as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    state.setQuery('Leclerc');
    expect(firstSignal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(client.searchNearby).toHaveBeenCalledTimes(3);
    expect(vi.mocked(client.searchNearby).mock.calls[2][0].query).toBe('Leclerc');

    // La première requête répond après coup : elle doit être ignorée.
    resolveFirst([midStation]);
    await flushPromises();
    expect(state.status.value).toBe('loading');

    resolveSecond([farStation]);
    await flushPromises();
    expect(state.status.value).toBe('results');
    expect(state.results.value.map(item => item.id)).toEqual(['far']);
  });

  it('filtre par rayon et par recherche sans relancer de requête réseau', async () => {
    const { state, client } = setup();
    vi.mocked(client.searchNearby).mockResolvedValue([nearStation, midStation, farStation]);

    await state.useMapCenter();
    await flushPromises();
    expect(state.results.value.map(item => item.id)).toEqual(['near', 'mid']);

    state.setRadiusKm(20);
    await flushPromises();
    expect(state.results.value.map(item => item.id)).toEqual(['near', 'mid', 'far']);
    expect(client.searchNearby).toHaveBeenCalledTimes(1);

    state.setRadiusKm(5);
    await flushPromises();
    expect(state.results.value.map(item => item.id)).toEqual(['near', 'mid']);

    state.setRadiusKm(50);
    await flushPromises();
    expect(state.results.value.map(item => item.id)).toEqual(['near', 'mid', 'far']);

    state.setQuery('total');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    expect(client.searchNearby).toHaveBeenCalledTimes(2);
    expect(state.results.value.map(item => item.id)).toEqual(['mid']);

    state.setQuery('inconnue');
    state.setRadiusKm(20);
    // Le filtrage client retire immédiatement l'ancien résultat non correspondant.
    expect(state.status.value).toBe('empty');
  });

  it('passe en état vide, en erreur puis réessaie avec succès', async () => {
    const { state, client } = setup();
    vi.mocked(client.searchNearby).mockResolvedValueOnce([nearStation]);

    await state.useMapCenter();
    await flushPromises();
    state.setRadiusKm(5);
    state.setQuery('aucun resultat');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    // Le mock renvoie nearStation mais le filtre texte client ne correspond pas.
    expect(state.status.value).toBe('empty');

    vi.mocked(client.searchNearby).mockRejectedValueOnce(
      new PoiApiError(fr.explore.errors.server, 'server', 502),
    );
    state.setQuery('');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    expect(state.status.value).toBe('error');
    expect(state.errorMessage.value).toBe(fr.explore.errors.server);

    vi.mocked(client.searchNearby).mockResolvedValueOnce([farStation]);
    state.setRadiusKm(50);
    state.retry();
    await flushPromises();
    expect(state.status.value).toBe('results');
    expect(state.results.value.map(item => item.id)).toEqual(['far']);
    expect(state.errorMessage.value).toBe('');
  });

  it('réinitialise l’origine et libère les requêtes en vol', async () => {
    const { state, client } = setup();
    vi.mocked(client.searchNearby).mockResolvedValue([nearStation]);

    await state.useMapCenter();
    await flushPromises();
    expect(state.origin.value).not.toBeNull();

    state.resetOrigin();
    expect(state.origin.value).toBeNull();
    expect(state.originSource.value).toBeNull();
    expect(state.locationStatus.value).toBe('idle');
    expect(state.status.value).toBe('idle');
    expect(state.results.value).toEqual([]);
    expect(state.errorMessage.value).toBe('');

    state.setQuery('Total');
    state.dispose();
    await vi.advanceTimersByTimeAsync(400);
    expect(client.searchNearby).toHaveBeenCalledTimes(1);
  });
});
