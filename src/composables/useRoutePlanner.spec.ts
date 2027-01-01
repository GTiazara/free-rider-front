import { describe, expect, it, vi } from 'vitest';
import { fr } from '@/i18n/fr';
import { markRoutingRoutes } from '@/services/http/cachedRoutingClient';
import { RoutingApiError, type RoutingClient } from '@/services/routing';
import type { MapCoords } from '@/types/geo';
import type { RouteDestination, RouteOption, RouteProfile } from '@/types/routing';
import { useRoutePlanner } from './useRoutePlanner';

const destination: RouteDestination = {
  id: 'photon:N:1',
  label: 'Place Bellecour',
  subtitle: '69002 Lyon, France',
  coords: { lat: 45.7575, lon: 4.8322 },
};

const primaryCar: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometry: [
    { lat: 45.764, lon: 4.8357 },
    { lat: 45.7575, lon: 4.8322 },
  ],
};

const alternateCar: RouteOption = {
  ...primaryCar,
  id: 'alternate-1',
  distanceMeters: 10566,
  durationSeconds: 1549,
};

const bicycleRoute: RouteOption = {
  ...primaryCar,
  id: 'alternate-2',
  profile: 'bicycle',
  distanceMeters: 6222,
  durationSeconds: 1334,
};

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function setup(initial: { user?: MapCoords | null; center?: MapCoords; defaultProfile?: RouteProfile } = {}) {
  let userLocation: MapCoords | null = initial.user ?? null;
  let mapCenter: MapCoords = initial.center ?? { lat: 45.764, lon: 4.8357 };
  const calculateRoute = vi.fn<RoutingClient['calculateRoute']>();
  const planner = useRoutePlanner({
    client: { calculateRoute },
    getMapCenter: () => mapCenter,
    getUserLocation: () => userLocation,
    defaultProfile: initial.defaultProfile,
  });
  return {
    planner,
    calculateRoute,
    setUserLocation: (coords: MapCoords | null) => {
      userLocation = coords;
    },
    setMapCenter: (coords: MapCoords) => {
      mapCenter = coords;
    },
  };
}

describe('useRoutePlanner', () => {
  it('sans GPS, ouvre en attente du départ et ne calcule qu’après « Partir d’ici »', async () => {
    const { planner, calculateRoute, setMapCenter } = setup();
    calculateRoute.mockResolvedValue([primaryCar, alternateCar]);

    planner.open(destination);

    expect(planner.isOpen.value).toBe(true);
    expect(planner.destination.value).toEqual(destination);
    expect(planner.originMode.value).toBe('center');
    expect(planner.status.value).toBe('idle');
    expect(calculateRoute).not.toHaveBeenCalled();

    setMapCenter({ lat: 45.75, lon: 4.82 });
    planner.setOriginMode('center');
    expect(planner.status.value).toBe('loading');
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      from: { lat: 45.75, lon: 4.82 },
      to: destination.coords,
      profile: 'car',
      alternatives: 2,
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
    });
    expect(calculateRoute.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);

    await flushPromises();

    expect(planner.status.value).toBe('success');
    expect(planner.routes.value).toEqual([primaryCar, alternateCar]);
    expect(planner.selectedRouteId.value).toBe('primary');
    expect(planner.selectedRoute.value).toEqual(primaryCar);
    expect(planner.errorMessage.value).toBe('');
  });

  it('avec GPS, ouvre sur « Ma position » et calcule immédiatement depuis la position utilisateur', async () => {
    const user = { lat: 48.8566, lon: 2.3522 };
    const { planner, calculateRoute } = setup({ user });
    calculateRoute.mockResolvedValue([primaryCar]);

    planner.open(destination);
    await flushPromises();

    expect(planner.originMode.value).toBe('user');
    expect(planner.status.value).toBe('success');
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0].from).toEqual(user);
    expect(planner.selectedRoute.value).toEqual(primaryCar);
  });

  it('bascule de « Ma position » vers « Partir d’ici » en relisant le centre courant de la carte', async () => {
    const user = { lat: 48.8566, lon: 2.3522 };
    const { planner, calculateRoute, setMapCenter } = setup({ user });
    calculateRoute.mockResolvedValue([primaryCar]);

    planner.open(destination);
    await flushPromises();

    setMapCenter({ lat: 45.8, lon: 4.9 });
    planner.setOriginMode('center');
    await flushPromises();

    expect(planner.originMode.value).toBe('center');
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(calculateRoute.mock.calls[1][0].from).toEqual({ lat: 45.8, lon: 4.9 });
  });

  it('refuse de sélectionner « Ma position » sans position GPS', () => {
    const { planner } = setup();
    planner.open(destination);
    planner.setOriginMode('user');
    expect(planner.originMode.value).toBe('center');
  });

  it('sans GPS, changer de profil avant tout calcul ne lance pas de requête, puis relance après calcul', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([{ ...primaryCar, profile: 'bicycle' }]);

    planner.open(destination);
    planner.setProfile('bicycle');
    expect(calculateRoute).not.toHaveBeenCalled();
    expect(planner.profile.value).toBe('bicycle');

    planner.setOriginMode('center');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0].profile).toBe('bicycle');

    planner.setProfile('pedestrian');
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(calculateRoute.mock.calls[1][0].profile).toBe('pedestrian');
  });

  it('mémorise les options d’évitement sans calcul avant « Partir d’ici », puis recalcule à chaque changement actif', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([primaryCar]);

    planner.open(destination);
    expect(planner.avoidOptions.value).toEqual({
      avoidHighways: false,
      avoidTolls: false,
      avoidFerries: false,
    });

    planner.setAvoidOption('avoidHighways', true);
    expect(planner.avoidOptions.value.avoidHighways).toBe(true);
    expect(calculateRoute).not.toHaveBeenCalled();

    planner.setOriginMode('center');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: false,
      avoidFerries: false,
    });

    planner.setAvoidOption('avoidHighways', true);
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    planner.setAvoidOption('avoidTolls', true);
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(calculateRoute.mock.calls[1][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: true,
      avoidFerries: false,
    });

    planner.setAvoidOption('avoidHighways', false);
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(3);
    expect(calculateRoute.mock.calls[2][0].avoid).toEqual({
      avoidHighways: false,
      avoidTolls: true,
      avoidFerries: false,
    });
  });

  it('filtre les options selon le profil sans perdre la préférence lors d’un retour au profil initial', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([primaryCar]);

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    planner.setAvoidOption('avoidHighways', true);
    planner.setAvoidOption('avoidFerries', true);
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(3);
    expect(calculateRoute.mock.calls[2][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: false,
      avoidFerries: true,
    });

    planner.setProfile('bicycle');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(4);
    expect(calculateRoute.mock.calls[3][0]).toMatchObject({
      profile: 'bicycle',
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: true },
    });

    planner.setAvoidOption('avoidHighways', false);
    expect(planner.avoidOptions.value.avoidHighways).toBe(true);
    expect(calculateRoute).toHaveBeenCalledTimes(4);

    planner.setAvoidOption('avoidFerries', false);
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(5);
    expect(calculateRoute.mock.calls[4][0].avoid).toEqual({
      avoidHighways: false,
      avoidTolls: false,
      avoidFerries: false,
    });

    planner.setProfile('car');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(6);
    expect(calculateRoute.mock.calls[5][0].avoid).toEqual({
      avoidHighways: true,
      avoidTolls: false,
      avoidFerries: false,
    });
  });

  it('gère la préférence trafic pour les profils motorisés sans la perdre au retour', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([primaryCar]);

    planner.open(destination);
    expect(planner.traffic.value).toBe(false);
    expect(planner.trafficApplicable.value).toBe(true);

    planner.setTraffic(true);
    expect(planner.traffic.value).toBe(true);
    expect(calculateRoute).not.toHaveBeenCalled();

    planner.setOriginMode('center');
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0].traffic).toBe(true);

    planner.setTraffic(true);
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    planner.setProfile('bicycle');
    await flushPromises();
    expect(planner.trafficApplicable.value).toBe(false);
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(calculateRoute.mock.calls[1][0]).toMatchObject({ profile: 'bicycle', traffic: false });
    expect(planner.traffic.value).toBe(true);

    planner.setTraffic(false);
    expect(planner.traffic.value).toBe(true);
    expect(calculateRoute).toHaveBeenCalledTimes(2);

    planner.setProfile('car');
    await flushPromises();
    expect(planner.trafficApplicable.value).toBe(true);
    expect(calculateRoute).toHaveBeenCalledTimes(3);
    expect(calculateRoute.mock.calls[2][0]).toMatchObject({ profile: 'car', traffic: true });

    planner.setTraffic(false);
    await flushPromises();
    expect(calculateRoute).toHaveBeenCalledTimes(4);
    expect(calculateRoute.mock.calls[3][0].traffic).toBe(false);

    planner.setProfile('pedestrian');
    expect(planner.trafficApplicable.value).toBe(false);
    planner.setTraffic(true);
    expect(planner.traffic.value).toBe(false);
    await flushPromises();
    expect(calculateRoute.mock.calls[4][0]).toMatchObject({ profile: 'pedestrian', traffic: false });
  });

  it('annule la requête précédente et ignore une réponse obsolète reçue dans le désordre', async () => {
    const user = { lat: 48.8566, lon: 2.3522 };
    const { planner, calculateRoute } = setup({ user });
    const first = deferred<RouteOption[]>();
    const second = deferred<RouteOption[]>();
    calculateRoute.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);

    planner.open(destination);
    const firstSignal = calculateRoute.mock.calls[0][0].signal as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    planner.setProfile('bicycle');
    expect(firstSignal.aborted).toBe(true);
    expect(calculateRoute).toHaveBeenCalledTimes(2);
    expect(calculateRoute.mock.calls[1][0].profile).toBe('bicycle');

    second.resolve([bicycleRoute]);
    await flushPromises();
    expect(planner.status.value).toBe('success');
    expect(planner.routes.value).toEqual([bicycleRoute]);
    expect(planner.selectedRouteId.value).toBe('alternate-2');

    first.resolve([primaryCar]);
    await flushPromises();
    expect(planner.routes.value).toEqual([bicycleRoute]);
    expect(planner.selectedRouteId.value).toBe('alternate-2');
  });

  it('passe en empty avec un message français si le service ne trouve aucun itinéraire (422)', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockRejectedValue(new RoutingApiError(fr.routing.errorNoRoute, 'no-route', 422));

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();

    expect(planner.status.value).toBe('empty');
    expect(planner.routes.value).toEqual([]);
    expect(planner.selectedRouteId.value).toBeNull();
    expect(planner.errorMessage.value).toBe(fr.routing.errorNoRoute);
  });

  it('passe en empty si la réponse 200 contient une liste vide', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([]);

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();

    expect(planner.status.value).toBe('empty');
    expect(planner.errorMessage.value).toBe(fr.routing.errorNoRoute);
  });

  it('gère une erreur réseau puis permet de réessayer', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute
      .mockRejectedValueOnce(new RoutingApiError(fr.routing.errorNetwork, 'network'))
      .mockResolvedValueOnce([primaryCar]);

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();

    expect(planner.status.value).toBe('error');
    expect(planner.errorMessage.value).toBe(fr.routing.errorNetwork);
    expect(planner.routes.value).toEqual([]);

    planner.retry();
    await flushPromises();

    expect(planner.status.value).toBe('success');
    expect(planner.routes.value).toEqual([primaryCar]);
    expect(planner.errorMessage.value).toBe('');
  });

  it('mappe une erreur inconnue en message réseau', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockRejectedValue(new Error('boom'));

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();

    expect(planner.status.value).toBe('error');
    expect(planner.errorMessage.value).toBe(fr.routing.errorNetwork);
  });

  it('sélectionne uniquement un itinéraire existant', async () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([primaryCar, alternateCar]);

    planner.open(destination);
    planner.setOriginMode('center');
    await flushPromises();

    planner.selectRoute('alternate-1');
    expect(planner.selectedRouteId.value).toBe('alternate-1');
    expect(planner.selectedRoute.value).toEqual(alternateCar);

    planner.selectRoute('inconnu');
    expect(planner.selectedRouteId.value).toBe('alternate-1');
  });

  it('ferme le panneau, annule la requête en cours et ignore sa réponse', async () => {
    const { planner, calculateRoute } = setup();
    const pending = deferred<RouteOption[]>();
    calculateRoute.mockImplementation(() => pending.promise);

    planner.open(destination);
    planner.setOriginMode('center');
    const signal = calculateRoute.mock.calls[0][0].signal as AbortSignal;
    expect(planner.status.value).toBe('loading');

    planner.close();
    expect(signal.aborted).toBe(true);
    expect(planner.isOpen.value).toBe(false);
    expect(planner.destination.value).toBeNull();
    expect(planner.status.value).toBe('idle');
    expect(planner.routes.value).toEqual([]);

    pending.resolve([primaryCar]);
    await flushPromises();
    expect(planner.status.value).toBe('idle');
    expect(planner.routes.value).toEqual([]);
  });

  it('applique un contexte de navigation restauré (profil, évitements filtrés, trafic)', () => {
    const { planner, calculateRoute } = setup();
    calculateRoute.mockResolvedValue([bicycleRoute]);

    planner.applyContext({
      profile: 'motorcycle',
      avoid: { avoidHighways: true, avoidTolls: true, avoidFerries: true },
      traffic: true,
    });
    expect(planner.profile.value).toBe('motorcycle');
    expect(planner.avoidOptions.value).toEqual({
      avoidHighways: true,
      avoidTolls: true,
      avoidFerries: true,
    });
    expect(planner.traffic.value).toBe(true);
    expect(planner.trafficApplicable.value).toBe(true);

    // Profil non motorisé : options non applicables remises à false et trafic désactivé.
    planner.applyContext({
      profile: 'pedestrian',
      avoid: { avoidHighways: true, avoidTolls: true, avoidFerries: true },
      traffic: true,
    });
    expect(planner.profile.value).toBe('pedestrian');
    expect(planner.avoidOptions.value).toEqual({
      avoidHighways: false,
      avoidTolls: false,
      avoidFerries: true,
    });
    expect(planner.traffic.value).toBe(false);
    expect(planner.trafficApplicable.value).toBe(false);

    // Clés d'évitement manquantes ou non booléennes : valeur false par défaut.
    planner.applyContext({
      profile: 'bicycle',
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: 'yes' },
      traffic: true,
    } as never);
    expect(planner.profile.value).toBe('bicycle');
    expect(planner.avoidOptions.value).toEqual({
      avoidHighways: false,
      avoidTolls: false,
      avoidFerries: false,
    });
    expect(planner.traffic.value).toBe(false);

    // Profil invalide : contexte entièrement ignoré.
    planner.applyContext({
      profile: 'truck',
      avoid: { avoidHighways: true, avoidTolls: false, avoidFerries: false },
      traffic: true,
    } as never);
    expect(planner.profile.value).toBe('bicycle');
    expect(planner.traffic.value).toBe(false);

    planner.applyContext(null as never);
    expect(planner.profile.value).toBe('bicycle');

    // Les options restaurées sont bien transmises au calcul suivant.
    planner.open(destination);
    planner.setOriginMode('center');
    expect(calculateRoute).toHaveBeenCalledTimes(1);
    expect(calculateRoute.mock.calls[0][0]).toMatchObject({
      profile: 'bicycle',
      traffic: false,
      avoid: { avoidHighways: false, avoidTolls: false, avoidFerries: false },
    });
  });

  it('dispose annule la requête active', () => {
    const user = { lat: 48.8566, lon: 2.3522 };
    const { planner, calculateRoute } = setup({ user });
    const pending = deferred<RouteOption[]>();
    calculateRoute.mockImplementation(() => pending.promise);

    planner.open(destination);
    const signal = calculateRoute.mock.calls[0][0].signal as AbortSignal;
    planner.dispose();
    expect(signal.aborted).toBe(true);
  });

  it('expose sourceNotice quand l’itinéraire provient du cache périmé puis l’efface', async () => {
    const user = { lat: 48.8566, lon: 2.3522 };
    const { planner, calculateRoute } = setup({ user });

    // Provenance stale-cache : notice affichée.
    const stale = markRoutingRoutes([primaryCar], 'stale-cache');
    calculateRoute.mockResolvedValueOnce(stale);
    planner.open(destination);
    await flushPromises();
    expect(planner.status.value).toBe('success');
    expect(planner.sourceNotice.value).toBe(fr.routing.staleRouteNotice);

    // Recalcul normal : la notice est effacée.
    calculateRoute.mockResolvedValueOnce(markRoutingRoutes([primaryCar], 'network'));
    planner.setProfile('motorcycle');
    await flushPromises();
    expect(planner.sourceNotice.value).toBe('');

    // Erreur : pas de notice résiduelle.
    calculateRoute.mockResolvedValueOnce(markRoutingRoutes([primaryCar], 'stale-cache'));
    planner.setProfile('car');
    await flushPromises();
    expect(planner.sourceNotice.value).toBe(fr.routing.staleRouteNotice);

    calculateRoute.mockRejectedValueOnce(new RoutingApiError(fr.routing.errorServer, 'server', 502));
    planner.setProfile('motorcycle');
    await flushPromises();
    expect(planner.status.value).toBe('error');
    expect(planner.sourceNotice.value).toBe('');
  });
});
