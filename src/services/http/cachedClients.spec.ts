import { describe, expect, it, vi } from 'vitest';
import { fr } from '@/i18n/fr';
import { GeocodingApiError } from '@/services/geocoding';
import { RoutingApiError, type CalculateRouteParams, type RoutingClient } from '@/services/routing';
import type { GeocodingPlace, MapCoords } from '@/types/geo';
import type { RouteOption } from '@/types/routing';
import { CircuitBreaker, CircuitOpenError } from './circuitBreaker';
import {
  getGeocodingPlaceSource,
  withGeocodingCache,
} from './cachedGeocodingClient';
import {
  getRoutingRouteSource,
  markRoutingRoutes,
  routingRequestKey,
  withRoutingCache,
} from './cachedRoutingClient';

const from: MapCoords = { lat: 45.764, lon: 4.8357 };
const to: MapCoords = { lat: 45.7575, lon: 4.8322 };

const route: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometry: [from, to],
};

const place: GeocodingPlace = {
  id: 'photon:N:1',
  label: 'Lyon',
  subtitle: 'France',
  lat: 45.7578,
  lon: 4.832,
  type: 'city',
};

function routeParams(overrides: Partial<CalculateRouteParams> = {}): CalculateRouteParams {
  return { from, to, profile: 'car', alternatives: 2, ...overrides };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('withRoutingCache (décorateur)', () => {
  it('sert un hit par clé exacte sans rappeler le client et marque la provenance', async () => {
    let now = 1000;
    const baseClient: RoutingClient = {
      calculateRoute: vi.fn().mockResolvedValue([route]),
    };
    const client = withRoutingCache(baseClient, {
      ttlMs: 1000,
      now: () => now,
      breaker: null,
    });

    const first = await client.calculateRoute(routeParams());
    expect(getRoutingRouteSource(first)).toBe('network');
    now = 1500;
    const second = await client.calculateRoute(routeParams());
    expect(baseClient.calculateRoute).toHaveBeenCalledTimes(1);
    expect(second === first).toBe(true);
    expect(getRoutingRouteSource(second)).toBe('cache');

    // Toute variation de paramètre produit une nouvelle clé.
    await client.calculateRoute(routeParams({ profile: 'bicycle' }));
    await client.calculateRoute(routeParams({ alternatives: 1 }));
    await client.calculateRoute(routeParams({ avoid: { avoidTolls: true } }));
    await client.calculateRoute(routeParams({ traffic: true }));
    await client.calculateRoute(routeParams({ to: { lat: 45.8, lon: 4.9 } }));
    expect(baseClient.calculateRoute).toHaveBeenCalledTimes(6);

    expect(routingRequestKey(routeParams())).toBe(routingRequestKey(routeParams({})));
    now = 2000;
    await client.calculateRoute(routeParams());
    expect(baseClient.calculateRoute).toHaveBeenCalledTimes(7);
  });

  it('déduplique les requêtes concurrentes identiques (single-flight)', async () => {
    const pending = deferred<RouteOption[]>();
    const baseClient: RoutingClient = {
      calculateRoute: vi.fn().mockImplementation(() => pending.promise),
    };
    const client = withRoutingCache(baseClient, { breaker: null });

    const callA = client.calculateRoute(routeParams());
    const callB = client.calculateRoute(routeParams());
    await Promise.resolve();
    expect(baseClient.calculateRoute).toHaveBeenCalledTimes(1);
    pending.resolve([route]);

    const [a, b] = await Promise.all([callA, callB]);
    expect(a).toEqual([route]);
    expect(b === a).toBe(true);
  });

  it('l’abandon d’un appelant n’annule pas les autres ; l’abandon de tous annule la requête', async () => {
    let underlyingSignal: AbortSignal | undefined;
    const first = deferred<RouteOption[]>();
    const baseClient: RoutingClient = {
      calculateRoute: vi.fn().mockImplementation((params: CalculateRouteParams) => {
        underlyingSignal = params.signal;
        return first.promise;
      }),
    };
    const client = withRoutingCache(baseClient, { breaker: null });

    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const callA = client.calculateRoute(routeParams({ signal: controllerA.signal }));
    const callB = client.calculateRoute(routeParams({ signal: controllerB.signal }));
    await Promise.resolve();

    controllerA.abort();
    await expect(callA).rejects.toMatchObject({ kind: 'aborted' });
    expect(underlyingSignal?.aborted).toBe(false);

    first.resolve([route]);
    await expect(callB).resolves.toEqual([route]);

    // Nouvelle clé concurrente : les deux appelants abandonnent → requête annulée.
    const second = deferred<RouteOption[]>();
    let secondSignal: AbortSignal | undefined;
    baseClient.calculateRoute = vi.fn().mockImplementation((params: CalculateRouteParams) => {
      secondSignal = params.signal;
      return second.promise;
    });
    const controllerC = new AbortController();
    const controllerD = new AbortController();
    const callC = client.calculateRoute(
      routeParams({ profile: 'motorcycle', signal: controllerC.signal }),
    );
    const callD = client.calculateRoute(
      routeParams({ profile: 'motorcycle', signal: controllerD.signal }),
    );
    await Promise.resolve();
    controllerC.abort();
    await expect(callC).rejects.toMatchObject({ kind: 'aborted' });
    expect(secondSignal?.aborted).toBe(false);
    controllerD.abort();
    await expect(callD).rejects.toMatchObject({ kind: 'aborted' });
    expect(secondSignal?.aborted).toBe(true);
  });

  it('rejette immédiatement un signal déjà abandonné sans appeler le client', async () => {
    const baseClient: RoutingClient = { calculateRoute: vi.fn() };
    const client = withRoutingCache(baseClient, { breaker: null });
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.calculateRoute(routeParams({ signal: controller.signal })),
    ).rejects.toMatchObject({ kind: 'aborted' });
    expect(baseClient.calculateRoute).not.toHaveBeenCalled();
  });

  it('sert le résultat périmé en cas de panne réseau/timeout/serveur et le marque stale-cache', async () => {
    let now = 0;
    const calculateRoute = vi.fn();
    const baseClient: RoutingClient = { calculateRoute };
    const client = withRoutingCache(baseClient, {
      ttlMs: 1000,
      now: () => now,
      breaker: null,
    });

    calculateRoute.mockResolvedValueOnce([route]);
    const fresh = await client.calculateRoute(routeParams());
    expect(getRoutingRouteSource(fresh)).toBe('network');

    now = 5000;
    calculateRoute.mockRejectedValueOnce(new RoutingApiError(fr.routing.errorNetwork, 'network'));
    const stale = await client.calculateRoute(routeParams());
    expect(stale).toEqual([route]);
    expect(getRoutingRouteSource(stale)).toBe('stale-cache');

    // Sans entrée périmée pour une autre clé : l'erreur est propagée.
    calculateRoute.mockRejectedValueOnce(new RoutingApiError(fr.routing.errorTimeout, 'timeout'));
    await expect(client.calculateRoute(routeParams({ traffic: true }))).rejects.toMatchObject({
      kind: 'timeout',
    });

    // Une annulation ou une absence d'itinéraire ne sert jamais de stale.
    now = 10_000;
    calculateRoute.mockRejectedValueOnce(new RoutingApiError(fr.routing.errorAborted, 'aborted'));
    await expect(client.calculateRoute(routeParams())).rejects.toMatchObject({ kind: 'aborted' });
    calculateRoute.mockRejectedValueOnce(new RoutingApiError(fr.routing.errorNoRoute, 'no-route', 422));
    await expect(client.calculateRoute(routeParams())).rejects.toMatchObject({ kind: 'no-route' });
  });

  it('ouvre le disjoncteur après plusieurs échecs et le referme après un essai réussi', async () => {
    let now = 0;
    const breaker = new CircuitBreaker({
      failureThreshold: 2,
      resetTimeoutMs: 1000,
      halfOpenMaxCalls: 1,
      now: () => now,
    });
    const calculateRoute = vi.fn();
    const client = withRoutingCache({ calculateRoute }, { breaker, ttlMs: 60_000 });

    calculateRoute.mockRejectedValue(new RoutingApiError(fr.routing.errorNetwork, 'network'));
    await expect(client.calculateRoute(routeParams())).rejects.toMatchObject({ kind: 'network' });
    await expect(client.calculateRoute(routeParams())).rejects.toMatchObject({ kind: 'network' });
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(breaker.currentState).toBe('open');

    await expect(client.calculateRoute(routeParams())).rejects.toBeInstanceOf(CircuitOpenError);
    expect(calculateRoute).toHaveBeenCalledTimes(2);

    now = 1000;
    calculateRoute.mockResolvedValueOnce([route]);
    await expect(client.calculateRoute(routeParams())).resolves.toEqual([route]);
    expect(breaker.currentState).toBe('closed');
  });

  it('markRoutingRoutes / getRoutingRouteSource suivent la provenance', () => {
    const routes = [route];
    expect(getRoutingRouteSource(routes)).toBeUndefined();
    expect(markRoutingRoutes(routes, 'stale-cache')).toBe(routes);
    expect(getRoutingRouteSource(routes)).toBe('stale-cache');
  });
});

describe('withGeocodingCache (décorateur)', () => {
  it('met en cache par clé exacte (q, limit, near, lang), déduplique et marque la provenance', async () => {
    let now = 0;
    const search = vi.fn().mockResolvedValue([place]);
    const client = withGeocodingCache({ search }, { ttlMs: 1000, now: () => now, breaker: null });

    const first = await client.search({ q: 'Lyon', limit: 5, near: from });
    expect(getGeocodingPlaceSource(first)).toBe('network');
    expect(search).toHaveBeenCalledTimes(1);

    now = 500;
    const second = await client.search({ q: 'Lyon ', limit: 5, near: { ...from } });
    expect(search).toHaveBeenCalledTimes(1);
    expect(second === first).toBe(true);
    expect(getGeocodingPlaceSource(second)).toBe('cache');

    await client.search({ q: 'Lyon', limit: 8, near: from });
    await client.search({ q: 'Lyon', limit: 5, near: null });
    await client.search({ q: 'Lyon', limit: 5, near: from, lang: 'en' });
    expect(search).toHaveBeenCalledTimes(4);
  });

  it('sert le résultat périmé en cas d’erreur serveur et propage sinon', async () => {
    let now = 0;
    const search = vi.fn();
    const client = withGeocodingCache({ search }, { ttlMs: 1000, now: () => now, breaker: null });

    search.mockResolvedValueOnce([place]);
    await client.search({ q: 'Lyon' });

    now = 10_000;
    search.mockRejectedValueOnce(new GeocodingApiError(fr.search.errorServer, 'server', 502));
    const stale = await client.search({ q: 'Lyon' });
    expect(stale).toEqual([place]);
    expect(getGeocodingPlaceSource(stale)).toBe('stale-cache');

    search.mockRejectedValueOnce(new GeocodingApiError(fr.search.errorNetwork, 'network'));
    await expect(client.search({ q: 'Paris' })).rejects.toMatchObject({ kind: 'network' });
  });
});
