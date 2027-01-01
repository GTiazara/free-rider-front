import { computed, readonly, ref } from 'vue';
import { fr } from '@/i18n/fr';
import { getRoutingRouteSource } from '@/services/http/cachedRoutingClient';
import { RoutingApiError, type RoutingClient } from '@/services/routing';
import type { MapCoords } from '@/types/geo';
import {
  applicableRouteAvoidOptions,
  createDefaultRouteAvoidOptions,
  isRouteAvoidApplicable,
  isRouteTrafficApplicable,
  ROUTE_AVOID_KEYS,
  ROUTE_PROFILES,
  type NavigationRoutingContext,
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
  const traffic = ref(false);
  const status = ref<RouteStatus>('idle');
  const routes = ref<RouteOption[]>([]);
  const selectedRouteId = ref<string | null>(null);
  const errorMessage = ref('');
  const sourceNotice = ref('');

  let activeController: AbortController | null = null;
  let requestSeq = 0;

  const selectedRoute = computed(
    () => routes.value.find(route => route.id === selectedRouteId.value) ?? null,
  );
  const trafficApplicable = computed(() => isRouteTrafficApplicable(profile.value));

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
    sourceNotice.value = '';
    routes.value = [];
    selectedRouteId.value = null;

    try {
      const result = await options.client.calculateRoute({
        from: resolvedOrigin.coords,
        to: destination.value.coords,
        profile: profile.value,
        alternatives,
        avoid: applicableRouteAvoidOptions(profile.value, avoidOptions.value),
        traffic: isRouteTrafficApplicable(profile.value) ? traffic.value : false,
        signal: controller.signal,
      });

      if (seq !== requestSeq) return;

      routes.value = result;
      if (result.length === 0) {
        status.value = 'empty';
        selectedRouteId.value = null;
        errorMessage.value = fr.routing.errorNoRoute;
        sourceNotice.value = '';
        return;
      }

      status.value = 'success';
      selectedRouteId.value = result[0].id;
      errorMessage.value = '';
      sourceNotice.value =
        getRoutingRouteSource(result) === 'stale-cache' ? fr.routing.staleRouteNotice : '';
    } catch (error) {
      if (seq !== requestSeq) return;
      if (error instanceof RoutingApiError && error.kind === 'aborted') return;

      routes.value = [];
      selectedRouteId.value = null;
      sourceNotice.value = '';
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
    sourceNotice.value = '';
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

  function setTraffic(enabled: boolean) {
    if (!isRouteTrafficApplicable(profile.value)) return;
    if (traffic.value === enabled) return;
    traffic.value = enabled;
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

  function applyContext(context: NavigationRoutingContext) {
    if (!context || !(ROUTE_PROFILES as readonly string[]).includes(context.profile)) return;
    profile.value = context.profile;
    const requested = createDefaultRouteAvoidOptions();
    for (const key of ROUTE_AVOID_KEYS) {
      requested[key] = context.avoid?.[key] === true;
    }
    avoidOptions.value = applicableRouteAvoidOptions(profile.value, requested);
    traffic.value = isRouteTrafficApplicable(profile.value) && context.traffic === true;
  }

  function close() {
    cancelPending();
    isOpen.value = false;
    destination.value = null;
    status.value = 'idle';
    routes.value = [];
    selectedRouteId.value = null;
    errorMessage.value = '';
    sourceNotice.value = '';
  }

  return {
    isOpen: readonly(isOpen),
    destination: readonly(destination),
    originMode: readonly(originMode),
    profile: readonly(profile),
    avoidOptions: readonly(avoidOptions),
    traffic: readonly(traffic),
    trafficApplicable,
    status: readonly(status),
    routes: readonly(routes),
    selectedRouteId: readonly(selectedRouteId),
    selectedRoute,
    errorMessage: readonly(errorMessage),
    sourceNotice: readonly(sourceNotice),
    open,
    setProfile,
    setAvoidOption,
    setTraffic,
    setOriginMode,
    retry,
    selectRoute,
    applyContext,
    close,
    dispose: cancelPending,
  };
}
