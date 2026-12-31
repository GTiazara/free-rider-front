import { computed, readonly, ref } from 'vue';
import { fr } from '@/i18n/fr';
import { RoutingApiError, type RoutingClient } from '@/services/routing';
import type { MapCoords } from '@/types/geo';
import {
  applicableRouteAvoidOptions,
  createDefaultRouteAvoidOptions,
  isRouteAvoidApplicable,
  type RouteAvoidKey,
  type RouteAvoidOptions,
  type RouteDestination,
  type RouteOption,
  type RouteOriginMode,
  type RouteProfile,
  type RouteStatus,
} from '@/types/routing';

export interface UseRoutePlannerOptions {
  client: RoutingClient;
  getMapCenter: () => MapCoords;
  getUserLocation?: () => MapCoords | null;
  defaultProfile?: RouteProfile;
  alternatives?: number;
}

function normalizeAlternatives(raw: number | undefined): number {
  if (raw == null || !Number.isInteger(raw)) return 2;
  return Math.min(2, Math.max(0, raw));
}

export function useRoutePlanner(options: UseRoutePlannerOptions) {
  const alternatives = normalizeAlternatives(options.alternatives);

  const isOpen = ref(false);
  const destination = ref<RouteDestination | null>(null);
  const originMode = ref<RouteOriginMode>('center');
  const profile = ref<RouteProfile>(options.defaultProfile ?? 'car');
  const avoidOptions = ref<RouteAvoidOptions>(createDefaultRouteAvoidOptions());
  const status = ref<RouteStatus>('idle');
  const routes = ref<RouteOption[]>([]);
  const selectedRouteId = ref<string | null>(null);
  const errorMessage = ref('');

  let activeController: AbortController | null = null;
  let requestSeq = 0;

  const selectedRoute = computed(
    () => routes.value.find(route => route.id === selectedRouteId.value) ?? null,
  );

  function cancelPending() {
    requestSeq += 1;
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  function resolveOrigin(): { mode: RouteOriginMode; coords: MapCoords } {
    const userLocation = options.getUserLocation?.() ?? null;
    if (originMode.value === 'user' && userLocation) {
      return { mode: 'user', coords: userLocation };
    }
    return { mode: 'center', coords: options.getMapCenter() };
  }

  async function calculate() {
    if (!isOpen.value || !destination.value) return;

    const resolvedOrigin = resolveOrigin();
    originMode.value = resolvedOrigin.mode;

    cancelPending();
    const controller = new AbortController();
    activeController = controller;
    const seq = requestSeq;

    status.value = 'loading';
    errorMessage.value = '';
    routes.value = [];
    selectedRouteId.value = null;

    try {
      const result = await options.client.calculateRoute({
        from: resolvedOrigin.coords,
        to: destination.value.coords,
        profile: profile.value,
        alternatives,
        avoid: applicableRouteAvoidOptions(profile.value, avoidOptions.value),
        signal: controller.signal,
      });

      if (seq !== requestSeq) return;

      routes.value = result;
      if (result.length === 0) {
        status.value = 'empty';
        selectedRouteId.value = null;
        errorMessage.value = fr.routing.errorNoRoute;
        return;
      }

      status.value = 'success';
      selectedRouteId.value = result[0].id;
      errorMessage.value = '';
    } catch (error) {
      if (seq !== requestSeq) return;
      if (error instanceof RoutingApiError && error.kind === 'aborted') return;

      routes.value = [];
      selectedRouteId.value = null;
      if (error instanceof RoutingApiError && error.kind === 'no-route') {
        status.value = 'empty';
        errorMessage.value = error.message;
      } else {
        status.value = 'error';
        errorMessage.value =
          error instanceof RoutingApiError ? error.message : fr.routing.errorNetwork;
      }
    } finally {
      if (seq === requestSeq) {
        activeController = null;
      }
    }
  }

  function open(nextDestination: RouteDestination) {
    cancelPending();
    destination.value = nextDestination;
    isOpen.value = true;
    errorMessage.value = '';
    routes.value = [];
    selectedRouteId.value = null;

    const hasUserLocation = Boolean(options.getUserLocation?.());
    originMode.value = hasUserLocation ? 'user' : 'center';
    if (hasUserLocation) {
      void calculate();
    } else {
      status.value = 'idle';
    }
  }

  function setProfile(nextProfile: RouteProfile) {
    const changed = profile.value !== nextProfile;
    profile.value = nextProfile;
    if (
      changed &&
      isOpen.value &&
      destination.value &&
      (originMode.value === 'user' || status.value !== 'idle')
    ) {
      void calculate();
    }
  }

  function setAvoidOption(key: RouteAvoidKey, enabled: boolean) {
    if (!isRouteAvoidApplicable(profile.value, key)) return;
    if (avoidOptions.value[key] === enabled) return;

    avoidOptions.value = { ...avoidOptions.value, [key]: enabled };
    if (
      isOpen.value &&
      destination.value &&
      (originMode.value === 'user' || status.value !== 'idle')
    ) {
      void calculate();
    }
  }

  function setOriginMode(nextMode: RouteOriginMode) {
    if (nextMode === 'user' && !options.getUserLocation?.()) return;
    originMode.value = nextMode;
    if (isOpen.value && destination.value) {
      void calculate();
    }
  }

  function retry() {
    if (isOpen.value && destination.value) {
      void calculate();
    }
  }

  function selectRoute(routeId: string) {
    if (routes.value.some(route => route.id === routeId)) {
      selectedRouteId.value = routeId;
    }
  }

  function close() {
    cancelPending();
    isOpen.value = false;
    destination.value = null;
    status.value = 'idle';
    routes.value = [];
    selectedRouteId.value = null;
    errorMessage.value = '';
  }

  return {
    isOpen: readonly(isOpen),
    destination: readonly(destination),
    originMode: readonly(originMode),
    profile: readonly(profile),
    avoidOptions: readonly(avoidOptions),
    status: readonly(status),
    routes: readonly(routes),
    selectedRouteId: readonly(selectedRouteId),
    selectedRoute,
    errorMessage: readonly(errorMessage),
    open,
    setProfile,
    setAvoidOption,
    setOriginMode,
    retry,
    selectRoute,
    close,
    dispose: cancelPending,
  };
}
