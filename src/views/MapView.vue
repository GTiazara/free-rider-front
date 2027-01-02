<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { IonContent, IonPage, onIonViewDidEnter } from '@ionic/vue';
import {
  AlertTriangle,
  Compass,
  Fuel,
  LocateFixed,
  Minus,
  Music2,
  Navigation2,
  Plus,
  RotateCcw,
  WifiOff,
  X,
} from 'lucide-vue-next';
import MapCanvas from '@/components/map/MapCanvas.vue';
import NavigationInstructionCard from '@/components/navigation/NavigationInstructionCard.vue';
import NavigationPanel from '@/components/navigation/NavigationPanel.vue';
import RoutePlannerPanel from '@/components/routing/RoutePlannerPanel.vue';
import AddressSearchBar from '@/components/search/AddressSearchBar.vue';
import PlaceSummarySheet from '@/components/search/PlaceSummarySheet.vue';
import { useAddressSearch } from '@/composables/useAddressSearch';
import { useMapState } from '@/composables/useMapState';
import { useMusicPlayer } from '@/composables/useMusicPlayer';
import { useNavigation } from '@/composables/useNavigation';
import { useNavigationPresentation } from '@/composables/useNavigationPresentation';
import { useRoutePlanner } from '@/composables/useRoutePlanner';
import { APP_VERSION, formatAppVersion } from '@/config/appVersion';
import { getMapConfig } from '@/config/mapConfig';
import { resolveNavigationPitch } from '@/utils/navigationPresentation';
import { fr } from '@/i18n/fr';
import { createGeocodingClient } from '@/services/geocoding';
import { createGeolocationAdapter } from '@/services/geolocation';
import { withGeocodingCache } from '@/services/http/cachedGeocodingClient';
import { withRoutingCache } from '@/services/http/cachedRoutingClient';
import { CircuitBreaker } from '@/services/http/circuitBreaker';
import { createRoutingClient } from '@/services/routing';
import { createDuckingVoiceGuidance } from '@/services/music/musicDucking';
import { createVoiceGuidance } from '@/services/voiceGuidance';
import type { GeocodingPlace, MapCoords, MapStatus, MapViewportState } from '@/types/geo';
import type { NearbyPoi, PoiMapResults } from '@/types/poi';
import {
  applicableRouteAvoidOptions,
  isRouteTrafficApplicable,
  type RouteAvoidKey,
  type RouteOption,
  type RouteOriginMode,
  type RouteProfile,
} from '@/types/routing';

const config = getMapConfig();
const appVersionText = formatAppVersion();
const appVersionLabel = `${fr.version.label} ${APP_VERSION}`;
const mapState = useMapState();
const geoAdapter = createGeolocationAdapter();
// Résilience réseau : timeouts bornés, réessai des seules erreurs réseau/timeout
// client (jamais 422/502/504), cache TTL single-flight et repli périmé signalé.
const geocodingClient = withGeocodingCache(
  createGeocodingClient(config.apiBaseUrl, undefined, {
    timeoutMs: 7_000,
    retry: { attempts: 3, baseDelayMs: 300, maxDelayMs: 1_200, jitterRatio: 0.25 },
  }),
  {
    ttlMs: 300_000,
    maxEntries: 80,
    breaker: new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30_000 }),
  },
);
const routingClient = withRoutingCache(
  createRoutingClient(config.apiBaseUrl, undefined, {
    timeoutMs: 12_000,
    retry: { attempts: 3, baseDelayMs: 300, maxDelayMs: 1_500, jitterRatio: 0.25 },
  }),
  {
    ttlMs: 60_000,
    maxEntries: 40,
    breaker: new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30_000 }),
  },
);

const search = useAddressSearch({
  client: geocodingClient,
  debounceMs: 300,
  minChars: 3,
  limit: 8,
  getBiasLocation: () => mapState.userLocation.value ?? mapState.viewport.value.center,
});

const routePlanner = useRoutePlanner({
  client: routingClient,
  getMapCenter: () => mapState.viewport.value.center,
  getUserLocation: () => mapState.userLocation.value,
});

const musicPlayer = useMusicPlayer();
const navigation = useNavigation({
  geolocation: geoAdapter,
  routingClient,
  voice: createDuckingVoiceGuidance(createVoiceGuidance(), {
    beginDucking: () => musicPlayer.beginDucking(),
    endDucking: () => musicPlayer.endDucking(),
  }),
  getRoutingContext: () => {
    const profile = routePlanner.profile.value;
    return {
      profile,
      avoid: applicableRouteAvoidOptions(profile, routePlanner.avoidOptions.value),
      traffic: isRouteTrafficApplicable(profile) && routePlanner.traffic.value,
    };
  },
});

const navigationPresentation = useNavigationPresentation();
const navigationPitch = computed(() =>
  resolveNavigationPitch(
    navigation.speedMetersPerSecond.value,
    navigationPresentation.perspectiveMode.value,
  ),
);
const navigationActive = computed(() => navigation.isActive.value);
const navigationFollowing = ref(true);

const displayedRoutes = computed<readonly RouteOption[]>(() => {
  if (navigationActive.value && navigation.route.value) {
    return [navigation.route.value];
  }
  return routePlanner.routes.value;
});

const displayedRouteId = computed<string | null>(() => {
  if (navigationActive.value && navigation.route.value) {
    return navigation.route.value.id;
  }
  return routePlanner.selectedRouteId.value;
});

const displayedRouteOriginMode = computed<RouteOriginMode>(() =>
  navigationActive.value ? 'user' : routePlanner.originMode.value,
);

const displayedUserLocation = computed<MapCoords | null>(() => {
  if (navigationActive.value) return navigation.position.value;
  return mapState.userLocation.value ?? null;
});

const navigationDestinationLabel = computed(
  () => navigation.destination.value?.label ?? routePlanner.destination.value?.label ?? '',
);

const mapRef = ref<InstanceType<typeof MapCanvas> | null>(null);
const topHudEl = ref<HTMLElement | null>(null);
const selectedPoiId = ref<string | null>(null);
const poiResultsFitted = ref(false);
let fittedPoiResults: PoiMapResults | null = null;
let poiFitTimer: ReturnType<typeof setTimeout> | null = null;
let poiFitAttempts = 0;
const POI_FIT_MAX_ATTEMPTS = 60;
const poiResultCountLabel = computed(() => {
  const count = mapState.poiResults.value?.pois.length ?? 0;
  return count <= 1
    ? fr.explore.resultCountOne.replace('{count}', String(count))
    : fr.explore.resultCountMany.replace('{count}', String(count));
});
const placeAnchorEl = ref<HTMLElement | null>(null);
const placeSheetHeight = ref(0);
const placeSheetWidth = ref(0);
let sheetObserver: ResizeObserver | null = null;
const routePlannerOpen = computed(
  () => routePlanner.isOpen.value && Boolean(routePlanner.destination.value),
);
const desktopMedia =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(min-width: 768px)')
    : null;
const isWideViewport = ref(desktopMedia?.matches ?? false);
const routeSidebarActive = computed(() => isWideViewport.value && routePlannerOpen.value);
const routePaddingBottom = computed(() =>
  routeSidebarActive.value ? 40 : placeSheetHeight.value + 40,
);
const routePaddingRight = computed(() =>
  routeSidebarActive.value ? Math.ceil(placeSheetWidth.value) + 36 : 28,
);

function handleWideViewportChange(event: MediaQueryListEvent) {
  isWideViewport.value = event.matches;
}
const navInstructionAnchorEl = ref<HTMLElement | null>(null);
const navPanelAnchorEl = ref<HTMLElement | null>(null);
const navInstructionHeight = ref(0);
const navPanelHeight = ref(0);
let navInstructionObserver: ResizeObserver | null = null;
let navPanelObserver: ResizeObserver | null = null;
const bearing = ref(mapState.viewport.value.bearing);

// Marge basse plafonnée pour que l'ouverture du speed-dial de détails ne
// modifie pas le cadrage de la carte (le HUD compact reste la référence).
const navigationPadding = computed(() => ({
  top: Math.round(navInstructionHeight.value + 20),
  bottom: Math.round(Math.min(navPanelHeight.value, 132) + 20),
  left: 28,
  right: 28,
}));

watch(
  placeAnchorEl,
  el => {
    sheetObserver?.disconnect();
    if (!el) {
      placeSheetHeight.value = 0;
      placeSheetWidth.value = 0;
      return;
    }
    const rect = el.getBoundingClientRect();
    placeSheetHeight.value = rect.height;
    placeSheetWidth.value = rect.width;
    if (typeof ResizeObserver !== 'undefined') {
      sheetObserver = new ResizeObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        const nextRect = entry.target.getBoundingClientRect();
        placeSheetHeight.value = nextRect.height;
        placeSheetWidth.value = nextRect.width;
      });
      sheetObserver.observe(el);
    }
  },
  { flush: 'post' },
);

watch(
  navInstructionAnchorEl,
  el => {
    navInstructionObserver?.disconnect();
    navInstructionObserver = null;
    navInstructionHeight.value = el ? el.getBoundingClientRect().height : 0;
    if (el && typeof ResizeObserver !== 'undefined') {
      navInstructionObserver = new ResizeObserver(entries => {
        const entry = entries[0];
        if (entry) navInstructionHeight.value = entry.target.getBoundingClientRect().height;
      });
      navInstructionObserver.observe(el);
    }
  },
  { flush: 'post' },
);

watch(
  navPanelAnchorEl,
  el => {
    navPanelObserver?.disconnect();
    navPanelObserver = null;
    navPanelHeight.value = el ? el.getBoundingClientRect().height : 0;
    if (el && typeof ResizeObserver !== 'undefined') {
      navPanelObserver = new ResizeObserver(entries => {
        const entry = entries[0];
        if (entry) navPanelHeight.value = entry.target.getBoundingClientRect().height;
      });
      navPanelObserver.observe(el);
    }
  },
  { flush: 'post' },
);

const showGpsBanner = computed(
  () =>
    (mapState.gpsStatus.value === 'denied' || mapState.gpsStatus.value === 'unavailable') &&
    Boolean(mapState.gpsMessage.value),
);

const gpsBadgeTone = computed(() => {
  if (mapState.gpsStatus.value === 'granted') return 'success';
  if (mapState.gpsStatus.value === 'locating') return 'warn';
  if (mapState.gpsStatus.value === 'denied' || mapState.gpsStatus.value === 'unavailable') {
    return 'danger';
  }
  return 'neutral';
});

const gpsBadgeLabel = computed(() => {
  switch (mapState.gpsStatus.value) {
    case 'granted':
      return fr.status.gpsActive;
    case 'locating':
      return fr.status.gpsLocating;
    case 'denied':
      return fr.status.gpsDenied;
    case 'unavailable':
      return fr.status.gpsUnavailable;
    default:
      return fr.status.gpsIdle;
  }
});

const showLoadingPill = computed(
  () =>
    mapState.mapStatus.value === 'loading' &&
    !search.isOpen.value &&
    !navigationActive.value,
);

function handleMapStatus(status: MapStatus) {
  mapState.setMapStatus(status);
  if (status === 'ready') {
    void nextTick(() => schedulePoiFitRetry(true));
  }
}

function handleViewportChange(next: MapViewportState) {
  mapState.setViewport(next);
  bearing.value = next.bearing;
}

function handleBearingChange(nextBearing: number) {
  bearing.value = nextBearing;
}

async function handleLocate() {
  mapState.setGpsState('locating');
  const outcome = await geoAdapter.getCurrentPosition();

  if (outcome.status === 'granted') {
    mapState.setUserLocation(outcome.location);
    mapState.setGpsState('granted');
    mapRef.value?.flyTo(outcome.location, 15);
  } else if (outcome.status === 'denied') {
    mapState.setGpsState('denied', fr.map.gpsDenied);
  } else {
    mapState.setGpsState('unavailable', fr.map.gpsUnavailable);
  }
}

function handleSelectPlace(place: GeocodingPlace) {
  routePlanner.close();
  selectedPoiId.value = null;
  search.selectPlace(place);
  mapState.setSelectedPlace(place);
  mapRef.value?.flyTo({ lat: place.lat, lon: place.lon }, 15);
}

function handleClearSearch() {
  routePlanner.close();
  selectedPoiId.value = null;
  search.clear();
  mapState.setSelectedPlace(null);
}

function handleClosePlaceSheet() {
  routePlanner.close();
  selectedPoiId.value = null;
  mapState.setSelectedPlace(null);
}

function handleSelectPoi(poi: NearbyPoi) {
  search.closeDropdown();
  routePlanner.close();
  selectedPoiId.value = poi.id;
  mapState.setSelectedPlace(poi.place);
  mapRef.value?.flyTo({ lat: poi.lat, lon: poi.lon }, 15);
}

function handleClearPoiResults() {
  if (selectedPoiId.value) {
    routePlanner.close();
    mapState.setSelectedPlace(null);
    selectedPoiId.value = null;
  }
  mapState.clearPoiResults();
}

function cancelPoiFitRetry() {
  if (poiFitTimer !== null) {
    clearTimeout(poiFitTimer);
    poiFitTimer = null;
  }
}

function fitPoiResultsIfNeeded(): boolean {
  const results = mapState.poiResults.value;
  if (!results || results.pois.length === 0) {
    fittedPoiResults = null;
    poiResultsFitted.value = false;
    return true;
  }
  if (fittedPoiResults === results) {
    poiResultsFitted.value = true;
    return true;
  }
  // Le HUD haut (recherche + bandeaux empilés) peut être plus haut que la marge
  // par défaut sur mobile : mesurer sa hauteur réelle pour ne pas masquer de repère.
  const topHudRect = topHudEl.value?.getBoundingClientRect();
  const topPadding =
    topHudRect && topHudRect.height > 0
      ? // Demi-repère (18 px) + respiration sous le bandeau.
        Math.ceil(topHudRect.bottom + 28)
      : isWideViewport.value
        ? 148
        : 168;
  const fitted =
    mapRef.value?.fitPoiResults(results.pois, results.origin, topPadding) ?? false;
  if (fitted) {
    fittedPoiResults = results;
    poiResultsFitted.value = true;
  }
  return fitted;
}

// Pendant une transition d'onglet, la taille du conteneur carte peut être
// momentanément insuffisante : réessayer jusqu'à obtenir un cadrage valide.
function schedulePoiFitRetry(resetAttempts = false) {
  if (resetAttempts) {
    cancelPoiFitRetry();
    poiFitAttempts = 0;
  }
  if (fitPoiResultsIfNeeded()) {
    cancelPoiFitRetry();
    return;
  }
  if (poiFitAttempts >= POI_FIT_MAX_ATTEMPTS || poiFitTimer !== null) return;
  poiFitAttempts += 1;
  poiFitTimer = setTimeout(() => {
    poiFitTimer = null;
    schedulePoiFitRetry();
  }, 50);
}

function handleCalculateRoute() {
  const place = mapState.selectedPlace.value;
  if (!place) return;
  search.closeDropdown();
  routePlanner.open({
    id: place.id,
    label: place.label,
    subtitle: place.subtitle,
    coords: { lat: place.lat, lon: place.lon },
  });
}

function handleCloseRoutePlanner() {
  routePlanner.close();
}

function handleSelectRouteProfile(profile: RouteProfile) {
  routePlanner.setProfile(profile);
}

function handleSelectRouteOrigin(mode: RouteOriginMode) {
  routePlanner.setOriginMode(mode);
}

function handleSetRouteAvoidOption(key: RouteAvoidKey, enabled: boolean) {
  routePlanner.setAvoidOption(key, enabled);
}

function handleSelectRoute(routeId: string) {
  routePlanner.selectRoute(routeId);
}

function handleSetRouteTraffic(enabled: boolean) {
  routePlanner.setTraffic(enabled);
}

function handleStartNavigation() {
  const route = routePlanner.selectedRoute.value ?? routePlanner.routes.value[0] ?? null;
  const destination = routePlanner.destination.value;
  if (!route || !destination) return;
  search.closeDropdown();
  navigationFollowing.value = true;
  navigation.start({ route, destination });
}

function handleSimulateNavigation() {
  const route = routePlanner.selectedRoute.value ?? routePlanner.routes.value[0] ?? null;
  const destination = routePlanner.destination.value;
  if (!route || !destination) return;
  search.closeDropdown();
  navigationFollowing.value = true;
  navigation.startSimulation({ route, destination });
}

function handleStopNavigation() {
  navigationFollowing.value = true;
  navigation.stop();
  musicPlayer.endDucking();
}

watch(
  () => navigation.status.value,
  status => {
    if (status === 'arrived' || status === 'idle') {
      musicPlayer.endDucking();
    }
  },
);

function handleNavigationFollowChange(following: boolean) {
  navigationFollowing.value = following;
}

function handleRecenterNavigation() {
  navigationFollowing.value = true;
  mapRef.value?.recenterNavigation();
}

function handleOnlineChange() {
  const online = navigator.onLine;
  mapState.setNetworkOnline(online);
  if (online && mapState.mapStatus.value === 'error') {
    mapRef.value?.reloadStyle();
  }
}

watch(
  () => mapState.poiResults.value,
  results => {
    if (!results) {
      fittedPoiResults = null;
      poiResultsFitted.value = false;
      cancelPoiFitRetry();
    } else if (fittedPoiResults !== results) {
      poiResultsFitted.value = false;
    }
    if (
      selectedPoiId.value &&
      (!results || !results.pois.some(poi => poi.id === selectedPoiId.value))
    ) {
      routePlanner.close();
      mapState.setSelectedPlace(null);
      selectedPoiId.value = null;
    }
    if (results) {
      void nextTick(() => schedulePoiFitRetry(true));
    }
  },
  { flush: 'post' },
);

onIonViewDidEnter(() => {
  void nextTick(() => {
    mapRef.value?.resize();
    schedulePoiFitRetry(true);
  });
});

onMounted(() => {
  window.addEventListener('online', handleOnlineChange);
  window.addEventListener('offline', handleOnlineChange);
  desktopMedia?.addEventListener('change', handleWideViewportChange);
  const restored = navigation.restore();
  if (restored) {
    navigationFollowing.value = true;
    routePlanner.applyContext(restored.context);
  }
  void nextTick(() => schedulePoiFitRetry(true));
});

onBeforeUnmount(() => {
  cancelPoiFitRetry();
  sheetObserver?.disconnect();
  sheetObserver = null;
  navInstructionObserver?.disconnect();
  navInstructionObserver = null;
  navPanelObserver?.disconnect();
  navPanelObserver = null;
  search.dispose();
  routePlanner.dispose();
  navigation.dispose();
  musicPlayer.endDucking();
  window.removeEventListener('online', handleOnlineChange);
  window.removeEventListener('offline', handleOnlineChange);
  desktopMedia?.removeEventListener('change', handleWideViewportChange);
});
</script>

<template>
  <IonPage>
    <IonContent :scroll-y="false">
      <div
        class="map-stage"
        :class="{ 'map-stage--navigating': navigationActive }"
        :data-poi-fitted="poiResultsFitted ? 'true' : 'false'"
        :style="{
          '--place-sheet-h': `${placeSheetHeight}px`,
          '--nav-panel-h': `${navPanelHeight}px`,
        }"
      >
        <MapCanvas
          ref="mapRef"
          class="map-layer"
          :style-url="config.mapStyleUrl"
          :initial-viewport="mapState.viewport.value"
          :user-location="displayedUserLocation"
          :selected-place="mapState.selectedPlace.value"
          :routes="displayedRoutes"
          :selected-route-id="displayedRouteId"
          :route-origin-mode="displayedRouteOriginMode"
          :route-padding-bottom="routePaddingBottom"
          :route-padding-right="routePaddingRight"
          :navigation-active="navigationActive"
          :navigation-position="navigation.position.value"
          :navigation-heading="navigation.heading.value"
          :navigation-speed-meters-per-second="navigation.speedMetersPerSecond.value"
          :navigation-progress-segment-index="navigation.progress.value?.segmentIndex ?? null"
          :navigation-snapped-point="navigation.progress.value?.snappedPoint ?? null"
          :navigation-marker-style="navigationPresentation.markerStyle.value"
          :navigation-pitch="navigationPitch"
          :navigation-padding="navigationPadding"
          :poi-results="mapState.poiResults.value"
          @status-change="handleMapStatus"
          @viewport-change="handleViewportChange"
          @bearing-change="handleBearingChange"
          @navigation-follow-change="handleNavigationFollowChange"
          @poi-select="handleSelectPoi"
        />

        <!-- Bandeau supérieur flottant : identité compacte + recherche + états séparés -->
        <header v-if="!navigationActive" ref="topHudEl" class="map-overlay top-hud">
          <div class="top-row">
            <div class="hud-card brand-pill">
              <span class="brand-mark" aria-hidden="true">
                <Navigation2 :size="15" />
              </span>
              <span class="brand-name">{{ fr.appName }}</span>
              <span class="brand-version" :title="appVersionLabel">
                <span class="sr-only">{{ fr.version.label }} </span>{{ appVersionText }}
              </span>
            </div>

            <AddressSearchBar
              class="top-search"
              :query="search.query.value"
              :status="search.status.value"
              :results="search.results.value"
              :error-message="search.errorMessage.value"
              :is-open="search.isOpen.value"
              @update:query="search.setQuery"
              @select="handleSelectPlace"
              @clear="handleClearSearch"
              @retry="search.retry"
              @close="search.closeDropdown"
            />

            <div class="hud-card status-pills" aria-label="États de la carte et du GPS">
              <span v-if="!mapState.networkOnline.value || mapState.mapStatus.value === 'error'" class="badge danger">
                <WifiOff :size="12" aria-hidden="true" />
                <span>{{ fr.status.mapOffline }}</span>
              </span>
              <span class="badge" :class="gpsBadgeTone">
                <LocateFixed :size="12" aria-hidden="true" />
                <span>{{ gpsBadgeLabel }}</span>
              </span>
            </div>

            <button
              type="button"
              class="hud-card music-hud-btn"
              :class="{
                'music-hud-btn--active':
                  musicPlayer.isPlaying.value || musicPlayer.ducking.value,
              }"
              :aria-label="fr.music.openPlayer"
              :title="fr.music.openPlayer"
              aria-haspopup="dialog"
              :aria-expanded="musicPlayer.isFullPlayerOpen.value"
              @click="musicPlayer.openFullPlayer()"
            >
              <Music2 :size="19" aria-hidden="true" />
              <span
                v-if="musicPlayer.isPlaying.value"
                class="music-hud-indicator"
                aria-hidden="true"
              />
            </button>
          </div>

          <div class="banner-stack">
            <Transition name="hud">
              <div
                v-if="!mapState.networkOnline.value"
                class="hud-card fr-alert banner-item"
                role="status"
                aria-live="polite"
              >
                <WifiOff :size="16" aria-hidden="true" />
                <span>{{ fr.map.offlineNotice }}</span>
              </div>
            </Transition>

            <Transition name="hud">
              <div
                v-if="mapState.mapStatus.value === 'error'"
                class="hud-card fr-alert banner-item"
                role="alert"
              >
                <AlertTriangle :size="16" aria-hidden="true" />
                <span class="banner-text">{{ fr.map.tilesError }}</span>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  @click="mapRef?.reloadStyle()"
                >
                  <RotateCcw :size="13" />
                  <span>{{ fr.map.retryTiles }}</span>
                </button>
              </div>
            </Transition>

            <Transition name="hud">
              <div
                v-if="showGpsBanner"
                class="hud-card fr-notice-warn banner-item"
                role="status"
                aria-live="polite"
              >
                <LocateFixed :size="16" aria-hidden="true" />
                <span class="banner-text">{{ mapState.gpsMessage.value }}</span>
                <button
                  type="button"
                  class="icon-button sm"
                  :aria-label="fr.map.dismiss"
                  @click="mapState.setGpsState('idle')"
                >
                  <X :size="14" />
                </button>
              </div>
            </Transition>

            <Transition name="hud">
              <div
                v-if="
                  !navigationActive &&
                  mapState.poiResults.value &&
                  mapState.poiResults.value.pois.length > 0
                "
                class="hud-card poi-results-banner banner-item"
                role="status"
                aria-live="polite"
              >
                <Fuel :size="16" aria-hidden="true" />
                <span class="banner-text">{{ poiResultCountLabel }}</span>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  :aria-label="fr.explore.clearResultsAriaLabel"
                  @click="handleClearPoiResults"
                >
                  <X :size="13" aria-hidden="true" />
                  <span>{{ fr.explore.clearResults }}</span>
                </button>
              </div>
            </Transition>
          </div>
        </header>

        <span v-if="!navigationActive" class="hud-card mobile-version" :title="appVersionLabel">
          <span class="sr-only">{{ fr.version.label }} </span>{{ appVersionText }}
        </span>

        <!-- Dock d'actions rapides vertical (style GeoPinpoint .action-shortcuts) -->
        <nav v-if="!navigationActive" class="map-overlay map-dock" aria-label="Contrôles de la carte">
          <button
            type="button"
            class="dock-btn"
            :class="{ active: mapState.gpsStatus.value === 'granted' }"
            :disabled="mapState.gpsStatus.value === 'locating'"
            :title="fr.map.locate"
            :aria-label="mapState.gpsStatus.value === 'locating' ? fr.map.locating : fr.map.locate"
            @click="handleLocate"
          >
            <span v-if="mapState.gpsStatus.value === 'locating'" class="spinner" />
            <LocateFixed v-else :size="19" />
          </button>

          <button
            type="button"
            class="dock-btn"
            :title="fr.map.resetNorth"
            :aria-label="fr.map.resetNorth"
            @click="mapRef?.resetNorth()"
          >
            <Compass
              :size="19"
              :style="{ transform: `rotate(${-bearing}deg)`, transition: 'transform 0.15s ease' }"
            />
          </button>

          <div class="dock-sep" aria-hidden="true" />

          <button
            type="button"
            class="dock-btn"
            :title="fr.map.zoomIn"
            :aria-label="fr.map.zoomIn"
            @click="mapRef?.zoomIn()"
          >
            <Plus :size="19" />
          </button>

          <button
            type="button"
            class="dock-btn"
            :title="fr.map.zoomOut"
            :aria-label="fr.map.zoomOut"
            @click="mapRef?.zoomOut()"
          >
            <Minus :size="19" />
          </button>
        </nav>

        <!-- Indicateur discret de chargement initial (masqué dès qu'une liste de suggestions est ouverte) -->
        <div
          v-if="showLoadingPill"
          class="map-overlay loading-pill"
          role="status"
        >
          <div class="hud-card loading-pill-inner">
            <span class="spinner" />
            <span>{{ fr.map.loading }}</span>
          </div>
        </div>

        <!-- Fiche synthétique du lieu sélectionné (bottom-sheet mobile / carte flottante desktop) -->
        <Transition name="hud">
          <div
            v-if="mapState.selectedPlace.value && !navigationActive"
            ref="placeAnchorEl"
            class="map-overlay place-anchor"
            :class="{ 'place-anchor--route': routePlannerOpen }"
          >
            <RoutePlannerPanel
              v-if="routePlanner.isOpen.value && routePlanner.destination.value"
              :destination="routePlanner.destination.value"
              :status="routePlanner.status.value"
              :profile="routePlanner.profile.value"
              :avoid-options="routePlanner.avoidOptions.value"
              :traffic="routePlanner.traffic.value"
              :routes="routePlanner.routes.value"
              :selected-route-id="routePlanner.selectedRouteId.value"
              :origin-mode="routePlanner.originMode.value"
              :has-user-location="Boolean(mapState.userLocation.value)"
              :error-message="routePlanner.errorMessage.value"
              :source-notice="routePlanner.sourceNotice.value"
              @close="handleCloseRoutePlanner"
              @select-profile="handleSelectRouteProfile"
              @set-avoid="handleSetRouteAvoidOption"
              @set-traffic="handleSetRouteTraffic"
              @select-origin="handleSelectRouteOrigin"
              @select-route="handleSelectRoute"
              @start-navigation="handleStartNavigation"
              @simulate-navigation="handleSimulateNavigation"
              @retry="routePlanner.retry"
            />
            <PlaceSummarySheet
              v-else
              :place="mapState.selectedPlace.value"
              @route="handleCalculateRoute"
              @close="handleClosePlaceSheet"
            />
          </div>
        </Transition>

        <!-- Guidage GPS actif : instruction en haut, HUD compact et speed-dial en bas -->
        <div
          v-if="navigationActive"
          ref="navInstructionAnchorEl"
          class="map-overlay nav-instruction-anchor"
        >
          <NavigationInstructionCard
            :status="navigation.status.value"
            :progress="navigation.progress.value"
            :voice-enabled="navigation.voiceEnabled.value"
            :destination-label="navigationDestinationLabel"
            @toggle-voice="navigation.toggleVoice"
          />
        </div>

        <Transition name="hud">
          <div
            v-if="navigationActive && !navigationFollowing"
            class="map-overlay nav-recenter-anchor"
          >
            <button
              type="button"
              class="nav-recenter-btn"
              :title="fr.navigation.recenterAriaLabel"
              :aria-label="fr.navigation.recenterAriaLabel"
              @click="handleRecenterNavigation"
            >
              <LocateFixed :size="17" aria-hidden="true" />
              <span>{{ fr.navigation.recenter }}</span>
            </button>
          </div>
        </Transition>

        <div
          v-if="navigationActive"
          ref="navPanelAnchorEl"
          class="map-overlay nav-panel-anchor"
        >
          <NavigationPanel
            :status="navigation.status.value"
            :progress="navigation.progress.value"
            :heading="navigation.heading.value"
            :map-bearing="bearing"
            :speed-meters-per-second="navigation.speedMetersPerSecond.value"
            :destination-label="navigationDestinationLabel"
            :route-distance-meters="navigation.route.value?.distanceMeters ?? 0"
            :route-duration-seconds="navigation.route.value?.durationSeconds ?? 0"
            :gps-error="navigation.gpsError.value"
            :gps-pending="navigation.gpsPending.value"
            :gps-stale="navigation.gpsStale.value"
            :gnss-quality="navigation.gnssQuality.value"
            :gnss-accuracy-meters="navigation.filteredAccuracyMeters.value"
            :gnss-raw-accuracy-meters="navigation.gnssRawAccuracyMeters.value"
            :speed-source="navigation.speedSource.value"
            :speed-confidence="navigation.speedConfidence.value"
            :is-stationary="navigation.isStationary.value"
            :notice="navigation.notice.value"
            :reroute-error="navigation.rerouteError.value"
            :offline="!mapState.networkOnline.value"
            :simulation="navigation.simulationActive.value"
            :simulation-time-scale="navigation.simulationTimeScale.value"
            :marker-style="navigationPresentation.markerStyle.value"
            :perspective-mode="navigationPresentation.perspectiveMode.value"
            @set-marker-style="navigationPresentation.setMarkerStyle"
            @set-perspective-mode="navigationPresentation.setPerspectiveMode"
            @stop="handleStopNavigation"
            @retry-gps="navigation.retryGps"
            @set-simulation-time-scale="navigation.setSimulationTimeScale"
          />
        </div>
      </div>
    </IonContent>
  </IonPage>
</template>

<style scoped>
.map-stage {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--map-bg);
}

.map-layer {
  position: absolute;
  inset: 0;
  z-index: 0;
}

.map-overlay {
  position: absolute;
  z-index: 20;
  pointer-events: none;
}

.map-overlay > * {
  pointer-events: auto;
}

.top-hud {
  top: max(12px, env(safe-area-inset-top));
  left: 12px;
  right: 12px;
  display: grid;
  gap: 8px;
  z-index: 40;
}

.top-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}

.brand-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px 7px 8px;
  border-radius: 14px;
  min-height: 46px;
  flex-shrink: 0;
}

.brand-mark {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  background: var(--primary);
  color: #fff;
}

.brand-name {
  font-size: 14.5px;
  font-weight: 800;
  letter-spacing: -0.3px;
  color: var(--ink);
}

.brand-version {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary-strong);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.mobile-version {
  display: none;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.top-search {
  flex: 1;
  max-width: 520px;
}

.status-pills {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 14px;
  min-height: 46px;
  flex-shrink: 0;
}

.music-hud-btn {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 46px;
  height: 46px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 14px;
  color: var(--primary-strong);
  transition: background 0.15s ease, color 0.15s ease;
}

.music-hud-btn:hover {
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.music-hud-btn--active {
  color: var(--primary);
}

.music-hud-indicator {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--primary);
  box-shadow: 0 0 0 2px #fff;
}

.banner-stack {
  display: grid;
  gap: 6px;
  max-width: 560px;
  width: 100%;
  pointer-events: none;
}

.banner-item {
  padding: 10px 12px;
  border-radius: 12px;
  pointer-events: auto;
}

.banner-text {
  flex: 1;
  min-width: 0;
}

.poi-results-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--primary);
  background: var(--primary-soft);
  color: var(--primary-strong);
  font-size: 13px;
  font-weight: 650;
}

.poi-results-banner .btn {
  flex-shrink: 0;
}

.map-dock {
  left: 12px;
  bottom: 24px;
  display: grid;
  gap: 4px;
  padding: 5px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow-md);
  pointer-events: auto;
}

.dock-btn {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--primary-strong);
  transition: background 0.14s ease, color 0.14s ease;
}

.dock-btn:hover:not(:disabled) {
  background: var(--primary-soft);
}

.dock-btn.active {
  background: var(--primary);
  color: #fff;
}

.dock-sep {
  height: 1px;
  margin: 2px 6px;
  background: var(--border);
}

.loading-pill {
  left: 50%;
  top: 72px;
  transform: translateX(-50%);
  z-index: 25;
}

.loading-pill-inner {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 14px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
  border-radius: 999px;
  white-space: nowrap;
}

.place-anchor {
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  width: min(440px, calc(100% - 140px));
  z-index: 30;
}

.nav-instruction-anchor {
  top: max(10px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  width: min(520px, calc(100% - 24px));
  z-index: 45;
}

.nav-panel-anchor {
  left: 12px;
  right: 12px;
  bottom: 32px;
  width: auto;
  z-index: 45;
}

.nav-recenter-anchor {
  right: 16px;
  bottom: calc(var(--nav-panel-h, 0px) + 44px);
  z-index: 46;
  transition: bottom 0.18s ease;
}

/* En navigation, l'échelle et l'attribution MapLibre laissent la place aux
   cadrans ronds vitesse/limitation (bas gauche) et au HUD (bas droite). */
.map-stage--navigating :deep(.maplibregl-ctrl-bottom-left) {
  left: 12px;
  bottom: calc(var(--nav-panel-h, 0px) + 44px);
  transition: bottom 0.18s ease;
}

.map-stage--navigating :deep(.maplibregl-ctrl-bottom-right) {
  right: 2px;
  bottom: 0;
}

.nav-recenter-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 42px;
  padding: 9px 15px;
  border: 1px solid rgba(13, 148, 136, 0.4);
  border-radius: 999px;
  background: var(--primary);
  color: #fff;
  font-size: 13px;
  font-weight: 750;
  line-height: 1.2;
  white-space: nowrap;
  box-shadow: 0 6px 16px rgba(13, 148, 136, 0.3);
  pointer-events: auto;
  transition: background 0.15s ease;
}

.nav-recenter-btn:hover {
  background: var(--primary-strong);
}

@media (min-width: 768px) {
  .place-anchor--route {
    top: 84px;
    bottom: 16px;
    left: auto;
    right: 16px;
    transform: none;
    width: min(420px, calc(100% - 32px));
    display: flex;
    flex-direction: column;
  }

  .place-anchor--route :deep(.route-planner) {
    flex: 1;
    min-height: 0;
    max-height: 100%;
  }
}

@media (max-width: 960px) {
  .status-pills {
    display: none;
  }
}

@media (max-width: 767px) {
  .top-hud {
    top: max(10px, env(safe-area-inset-top));
    left: 10px;
    right: 10px;
  }

  .brand-pill {
    display: none;
  }

  .mobile-version {
    display: inline-flex;
    align-items: center;
    position: absolute;
    left: 10px;
    bottom: max(46px, calc(var(--place-sheet-h, 0px) + 22px));
    z-index: 20;
    padding: 4px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: var(--primary-strong);
    white-space: nowrap;
    pointer-events: none;
    transition: bottom 0.18s ease;
  }

  .top-search {
    max-width: none;
  }

  .map-dock {
    left: auto;
    right: 10px;
    bottom: max(46px, calc(var(--place-sheet-h, 0px) + 22px));
    transition: bottom 0.18s ease;
  }

  .dock-btn {
    width: 42px;
    height: 42px;
  }

  .place-anchor {
    left: 10px;
    right: 10px;
    bottom: 10px;
    width: auto;
    transform: none;
  }

  .loading-pill {
    top: 66px;
  }

  .nav-instruction-anchor {
    left: 10px;
    right: 10px;
    width: auto;
    transform: none;
  }

  .nav-panel-anchor {
    left: 10px;
    right: 10px;
    bottom: 30px;
    width: auto;
    transform: none;
  }

  .nav-recenter-anchor {
    right: 10px;
    bottom: calc(var(--nav-panel-h, 0px) + 40px);
  }

  .map-stage--navigating :deep(.maplibregl-ctrl-bottom-left) {
    left: 10px;
    bottom: calc(var(--nav-panel-h, 0px) + 42px);
  }
}
</style>
