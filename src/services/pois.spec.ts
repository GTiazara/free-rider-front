import { describe, expect, it, vi } from 'vitest';
import { fr } from '@/i18n/fr';
import { GeocodingApiError, type GeocodingClient } from './geocoding';
import { createPoiClient, PoiApiError } from './pois';

const center = { lat: 45.764, lon: 4.8357 };
const station = {
  id: 'photon:N:1',
  label: 'Station service Total Access',
  subtitle: 'Lyon, France',
  lat: 45.75,
  lon: 4.85,
  type: 'house',
};

describe('createPoiClient', () => {
  it('interroge le géocodage avec le préfixe station service, la limite et le biais de proximité', async () => {
    const search = vi.fn().mockResolvedValue([station]);
    const client = createPoiClient({ search } as GeocodingClient);
    const controller = new AbortController();

    const results = await client.searchNearby({
      query: 'Total',
      center,
      signal: controller.signal,
    });

    expect(results).toEqual([station]);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith({
      q: 'station service Total',
      limit: 10,
      near: center,
      signal: controller.signal,
      lang: 'fr',
    });
  });

  it('utilise « station service » seul quand aucun texte n’est saisi et borne la limite à 10', async () => {
    const search = vi.fn().mockResolvedValue([]);
    const client = createPoiClient({ search } as GeocodingClient);

    await client.searchNearby({ query: '  ', center, limit: 50 });
    await client.searchNearby({ query: '', center, limit: 0 });

    expect(search.mock.calls[0][0]).toMatchObject({ q: 'station service', limit: 10 });
    expect(search.mock.calls[1][0]).toMatchObject({ q: 'station service', limit: 1 });
  });

  it('convertit les erreurs de géocodage en messages français dédiés aux lieux', async () => {
    const cases = [
      ['network', fr.explore.errors.network, undefined],
      ['timeout', fr.explore.errors.timeout, 504],
      ['server', fr.explore.errors.server, 502],
      ['aborted', fr.explore.errors.aborted, undefined],
    ] as const;

    for (const [kind, message, status] of cases) {
      const geocodingClient: GeocodingClient = {
        search: vi.fn().mockRejectedValue(new GeocodingApiError('erreur brute', kind, status)),
      };
      const client = createPoiClient(geocodingClient);

      await expect(client.searchNearby({ query: 'Total', center })).rejects.toMatchObject({
        name: 'PoiApiError',
        kind,
        message,
        status,
      });
    }
  });

  it('mappe une erreur inattendue sur une erreur réseau lisible', async () => {
    const client = createPoiClient({
      search: vi.fn().mockRejectedValue(new Error('boom')),
    } as unknown as GeocodingClient);

    await expect(client.searchNearby({ query: '', center })).rejects.toEqual(
      new PoiApiError(fr.explore.errors.network, 'network'),
    );
  });
});
