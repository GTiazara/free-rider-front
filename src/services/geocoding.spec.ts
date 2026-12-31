import { describe, expect, it, vi } from 'vitest';
import { createGeocodingClient, GeocodingApiError } from './geocoding';

describe('createGeocodingClient', () => {
  it('construit l’URL attendue et retourne les résultats', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            id: 'photon:N:1',
            label: 'Lyon',
            subtitle: 'France',
            lat: 45.7578,
            lon: 4.832,
            type: 'city',
          },
        ],
      }),
    } as Response);

    const client = createGeocodingClient('http://localhost:3000', fakeFetch);
    const places = await client.search({
      q: 'Lyon',
      limit: 5,
      near: { lat: 45.76, lon: 4.83 },
    });

    expect(places).toHaveLength(1);
    const calledUrl = new URL(fakeFetch.mock.calls[0][0]);
    expect(calledUrl.pathname).toBe('/geocoding/search');
    expect(calledUrl.searchParams.get('q')).toBe('Lyon');
    expect(calledUrl.searchParams.get('limit')).toBe('5');
    expect(calledUrl.searchParams.get('lang')).toBe('fr');
    expect(calledUrl.searchParams.get('lat')).toBe('45.76');
    expect(calledUrl.searchParams.get('lon')).toBe('4.83');
  });

  it('mappe 504 vers kind=timeout et 502 vers kind=server', async () => {
    const client504 = createGeocodingClient(
      '/api',
      vi.fn().mockResolvedValue({ ok: false, status: 504 } as Response),
    );
    await expect(client504.search({ q: 'Lyon' })).rejects.toMatchObject({
      kind: 'timeout',
      status: 504,
    });

    const client502 = createGeocodingClient(
      '/api',
      vi.fn().mockResolvedValue({ ok: false, status: 502 } as Response),
    );
    await expect(client502.search({ q: 'Lyon' })).rejects.toMatchObject({
      kind: 'server',
      status: 502,
    });
  });

  it('mappe AbortError vers kind=aborted et erreur réseau vers kind=network', async () => {
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    const clientAbort = createGeocodingClient('/api', vi.fn().mockRejectedValue(abortErr));
    await expect(clientAbort.search({ q: 'Lyon' })).rejects.toMatchObject({
      kind: 'aborted',
    });

    const clientNet = createGeocodingClient(
      '/api',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );
    await expect(clientNet.search({ q: 'Lyon' })).rejects.toBeInstanceOf(GeocodingApiError);
    await expect(clientNet.search({ q: 'Lyon' })).rejects.toMatchObject({
      kind: 'network',
    });
  });
});
