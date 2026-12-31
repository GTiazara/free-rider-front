import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeocodingApiError, type GeocodingClient } from '@/services/geocoding';
import type { GeocodingPlace } from '@/types/geo';
import { useAddressSearch } from './useAddressSearch';

const lyon: GeocodingPlace = {
  id: 'photon:N:1',
  label: 'Lyon',
  subtitle: 'Auvergne-Rhône-Alpes, France',
  lat: 45.7578,
  lon: 4.832,
  type: 'city',
};

const paris: GeocodingPlace = {
  id: 'photon:N:2',
  label: 'Paris',
  subtitle: 'Île-de-France, France',
  lat: 48.8566,
  lon: 2.3522,
  type: 'city',
};

describe('useAddressSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('n’envoie aucune requête en dessous de 3 caractères', async () => {
    const client: GeocodingClient = { search: vi.fn() };
    const search = useAddressSearch({ client, debounceMs: 300, minChars: 3 });

    search.setQuery('ly');
    await vi.advanceTimersByTimeAsync(500);

    expect(client.search).not.toHaveBeenCalled();
    expect(search.status.value).toBe('idle');
    expect(search.isOpen.value).toBe(false);
  });

  it('applique l’anti-rebond et affiche les résultats', async () => {
    const searchMock = vi.fn().mockResolvedValue([lyon]);
    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 300 });

    search.setQuery('Lyo');
    await vi.advanceTimersByTimeAsync(150);
    search.setQuery('Lyon');
    await vi.advanceTimersByTimeAsync(299);
    expect(searchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(search.status.value).toBe('results');
    expect(search.results.value).toEqual([lyon]);
    expect(search.isOpen.value).toBe(true);
  });

  it('ignore une réponse obsolète reçue dans le désordre', async () => {
    let resolveFirst!: (places: GeocodingPlace[]) => void;
    let resolveSecond!: (places: GeocodingPlace[]) => void;

    const searchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<GeocodingPlace[]>(resolve => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<GeocodingPlace[]>(resolve => {
            resolveSecond = resolve;
          }),
      );

    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 100 });

    search.setQuery('Lyon');
    await vi.advanceTimersByTimeAsync(100);
    const firstSignal = searchMock.mock.calls[0][0].signal as AbortSignal;

    search.setQuery('Paris');
    await vi.advanceTimersByTimeAsync(100);
    expect(firstSignal.aborted).toBe(true);

    resolveSecond([paris]);
    await Promise.resolve();
    await Promise.resolve();
    expect(search.results.value).toEqual([paris]);

    resolveFirst([lyon]);
    await Promise.resolve();
    await Promise.resolve();
    expect(search.results.value).toEqual([paris]);
  });

  it('ignore la réponse d’une requête précédente reçue pendant le debounce d’une nouvelle saisie', async () => {
    let resolveFirst!: (places: GeocodingPlace[]) => void;
    const searchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<GeocodingPlace[]>(resolve => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce([paris]);

    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 100 });

    search.setQuery('Lyon');
    await vi.advanceTimersByTimeAsync(100);
    expect(searchMock).toHaveBeenCalledTimes(1);

    search.setQuery('Paris');
    resolveFirst([lyon]);
    await Promise.resolve();
    await Promise.resolve();
    expect(search.results.value).toEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    expect(searchMock).toHaveBeenCalledTimes(2);
    expect(search.results.value).toEqual([paris]);
  });

  it('passe en état empty si aucun lieu n’est trouvé', async () => {
    const searchMock = vi.fn().mockResolvedValue([]);
    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 50 });

    search.setQuery('zzzzzz');
    await vi.advanceTimersByTimeAsync(50);

    expect(search.status.value).toBe('empty');
    expect(search.results.value).toEqual([]);
  });

  it('gère une erreur réseau et permet de réessayer', async () => {
    const searchMock = vi
      .fn()
      .mockRejectedValueOnce(new GeocodingApiError('Erreur réseau', 'network'))
      .mockResolvedValueOnce([lyon]);

    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 50 });
    search.setQuery('Lyon');
    await vi.advanceTimersByTimeAsync(50);

    expect(search.status.value).toBe('error');
    expect(search.errorMessage.value).toBe('Erreur réseau');

    search.retry();
    await Promise.resolve();
    await Promise.resolve();
    expect(search.status.value).toBe('results');
    expect(search.results.value).toEqual([lyon]);
  });

  it('met à jour la saisie lors de la sélection et réinitialise sur clear', async () => {
    const searchMock = vi.fn().mockResolvedValue([lyon]);
    const search = useAddressSearch({ client: { search: searchMock }, debounceMs: 50 });

    search.setQuery('Lyon');
    await vi.advanceTimersByTimeAsync(50);

    search.selectPlace(lyon);
    expect(search.query.value).toBe('Lyon');
    expect(search.isOpen.value).toBe(false);
    expect(search.status.value).toBe('idle');

    search.clear();
    expect(search.query.value).toBe('');
    expect(search.results.value).toEqual([]);
  });
});
