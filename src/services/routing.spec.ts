import { describe, expect, it, vi } from 'vitest';
import { fr } from '@/i18n/fr';
import type { RouteOption } from '@/types/routing';
import { createRoutingClient, RoutingApiError } from './routing';

const routeFixture: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometry: [
    { lat: 45.7578, lon: 4.832 },
    { lat: 45.7719, lon: 4.8902 },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('createRoutingClient', () => {
  it('construit l’URL attendue, transmet le signal et retourne les itinéraires', async () => {
    const fakeFetch = vi.fn().mockResolvedValue(jsonResponse({ routes: [routeFixture] }));
    const controller = new AbortController();
    const client = createRoutingClient('http://localhost:3000/', fakeFetch);

    const routes = await client.calculateRoute({
      from: { lat: 45.764, lon: 4.8357 },
      to: { lat: 45.75781, lon: 4.83201 },
      profile: 'bicycle',
      alternatives: 1,
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: true },
      signal: controller.signal,
    });

    expect(routes).toEqual([routeFixture]);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const calledUrl = new URL(fakeFetch.mock.calls[0][0]);
    expect(calledUrl.pathname).toBe('/routing/route');
    expect(calledUrl.searchParams.get('fromLat')).toBe('45.764');
    expect(calledUrl.searchParams.get('fromLon')).toBe('4.8357');
    expect(calledUrl.searchParams.get('toLat')).toBe('45.75781');
    expect(calledUrl.searchParams.get('toLon')).toBe('4.83201');
    expect(calledUrl.searchParams.get('profile')).toBe('bicycle');
    expect(calledUrl.searchParams.get('alternatives')).toBe('1');
    expect(calledUrl.searchParams.get('avoidHighways')).toBe('true');
    expect(calledUrl.searchParams.get('avoidTolls')).toBe('false');
    expect(calledUrl.searchParams.get('avoidFerries')).toBe('true');
    expect(fakeFetch.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  });

  it('utilise alternatives=2 par défaut et retourne une liste vide valide', async () => {
    const fakeFetch = vi.fn().mockResolvedValue(jsonResponse({ routes: [] }));
    const client = createRoutingClient('http://localhost:3000', fakeFetch);

    const routes = await client.calculateRoute({
      from: { lat: 45.764, lon: 4.8357 },
      to: { lat: 45.75781, lon: 4.83201 },
      profile: 'car',
    });

    expect(routes).toEqual([]);
    const calledUrl = new URL(fakeFetch.mock.calls[0][0]);
    expect(calledUrl.searchParams.get('alternatives')).toBe('2');
    expect(calledUrl.searchParams.get('avoidHighways')).toBe('false');
    expect(calledUrl.searchParams.get('avoidTolls')).toBe('false');
    expect(calledUrl.searchParams.get('avoidFerries')).toBe('false');
  });

  it('mappe 422 en erreur no-route avec le message français', async () => {
    const client = createRoutingClient(
      'http://localhost:3000',
      vi.fn().mockResolvedValue(jsonResponse({ statusCode: 422, message: 'secret' }, 422)),
    );

    await expect(
      client.calculateRoute({
        from: { lat: 0, lon: -140 },
        to: { lat: 45.7, lon: 4.8 },
        profile: 'car',
      }),
    ).rejects.toMatchObject({
      name: 'RoutingApiError',
      kind: 'no-route',
      status: 422,
      message: fr.routing.errorNoRoute,
    });
  });

  it('mappe 504 en timeout', async () => {
    const client = createRoutingClient(
      'http://localhost:3000',
      vi.fn().mockResolvedValue(jsonResponse({}, 504)),
    );

    await expect(
      client.calculateRoute({
        from: { lat: 45.7, lon: 4.8 },
        to: { lat: 45.8, lon: 4.9 },
        profile: 'car',
      }),
    ).rejects.toMatchObject({
      kind: 'timeout',
      status: 504,
      message: fr.routing.errorTimeout,
    });
  });

  it.each([500, 502, 503])('mappe le statut %s en erreur serveur', async status => {
    const client = createRoutingClient(
      'http://localhost:3000',
      vi.fn().mockResolvedValue(jsonResponse({}, status)),
    );

    await expect(
      client.calculateRoute({
        from: { lat: 45.7, lon: 4.8 },
        to: { lat: 45.8, lon: 4.9 },
        profile: 'car',
      }),
    ).rejects.toMatchObject({
      kind: 'server',
      status,
      message: fr.routing.errorServer,
    });
  });

  it('rejette une réponse 200 malformée en erreur serveur', async () => {
    const invalidPayloads: unknown[] = [
      {},
      { routes: 'nope' },
      { routes: [{ ...routeFixture, geometry: [] }] },
      { routes: [{ ...routeFixture, geometry: [{ lat: 95, lon: 4.8 }] }] },
      { routes: [{ ...routeFixture, profile: 'truck' }] },
      { routes: [{ ...routeFixture, distanceMeters: -1 }] },
      { routes: [{ ...routeFixture, durationSeconds: Number.NaN }] },
    ];

    for (const payload of invalidPayloads) {
      const client = createRoutingClient(
        'http://localhost:3000',
        vi.fn().mockResolvedValue(jsonResponse(payload)),
      );
      await expect(
        client.calculateRoute({
          from: { lat: 45.7, lon: 4.8 },
          to: { lat: 45.8, lon: 4.9 },
          profile: 'car',
        }),
      ).rejects.toMatchObject({ kind: 'server', message: fr.routing.errorServer });
    }
  });

  it('mappe un JSON illisible en erreur serveur', async () => {
    const response = {
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      },
    } as unknown as Response;
    const client = createRoutingClient('http://localhost:3000', vi.fn().mockResolvedValue(response));

    await expect(
      client.calculateRoute({
        from: { lat: 45.7, lon: 4.8 },
        to: { lat: 45.8, lon: 4.9 },
        profile: 'car',
      }),
    ).rejects.toMatchObject({ kind: 'server', message: fr.routing.errorServer });
  });

  it('mappe une erreur réseau en erreur network', async () => {
    const client = createRoutingClient(
      'http://localhost:3000',
      vi.fn().mockRejectedValue(new TypeError('fetch failed')),
    );

    await expect(
      client.calculateRoute({
        from: { lat: 45.7, lon: 4.8 },
        to: { lat: 45.8, lon: 4.9 },
        profile: 'car',
      }),
    ).rejects.toMatchObject({
      kind: 'network',
      message: fr.routing.errorNetwork,
    });
  });

  it('mappe une annulation en erreur aborted', async () => {
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    const client = createRoutingClient('http://localhost:3000', vi.fn().mockRejectedValue(abortError));

    try {
      await client.calculateRoute({
        from: { lat: 45.7, lon: 4.8 },
        to: { lat: 45.8, lon: 4.9 },
        profile: 'car',
      });
      expect.unreachable('la requête aurait dû être rejetée');
    } catch (error) {
      expect(error).toBeInstanceOf(RoutingApiError);
      expect((error as RoutingApiError).kind).toBe('aborted');
    }
  });
});
