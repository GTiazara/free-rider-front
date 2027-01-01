<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { IonContent, IonPage } from '@ionic/vue';
import {
  AlertTriangle,
  Fuel,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  RotateCcw,
  Search,
  WifiOff,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { useMapState } from '@/composables/useMapState';
import {
  POI_RADIUS_OPTIONS_KM,
  useNearbyPois,
  type PoiRadiusKm,
} from '@/composables/useNearbyPois';
import { DATA_SOURCES } from '@/config/dataSources';
import { getMapConfig } from '@/config/mapConfig';
import { fr } from '@/i18n/fr';
import { createGeocodingClient } from '@/services/geocoding';
import { createGeolocationAdapter } from '@/services/geolocation';
import { withGeocodingCache } from '@/services/http/cachedGeocodingClient';
import { CircuitBreaker } from '@/services/http/circuitBreaker';
import { createPoiClient } from '@/services/pois';

const config = getMapConfig();
const router = useRouter();
const mapState = useMapState();

// Même résilience que la recherche d'adresses : timeout borné, réessais ciblés,
// cache TTL single-flight et disjoncteur.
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
const poiClient = createPoiClient(geocodingClient);
const geoAdapter = createGeolocationAdapter();

const {
  query,
  origin,
  originSource,
  locationStatus,
  radiusKm,
  status,
  results,
  errorMessage,
  requestLocation,
  useMapCenter,
  setQuery,
  setRadiusKm,
  retry,
  resetOrigin,
  dispose,
} = useNearbyPois({
  client: poiClient,
  geolocation: geoAdapter,
  getMapCenter: () => mapState.viewport.value.center,
  onLocationResolved: location => {
    mapState.setUserLocation(location);
    mapState.setGpsState('granted');
  },
  onLocationFailed: failedStatus => {
    mapState.setGpsState(
      failedStatus === 'denied' ? 'denied' : 'unavailable',
      failedStatus === 'denied' ? fr.explore.gpsDenied : fr.explore.gpsUnavailable,
    );
  },
});

const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

const hasOrigin = computed(() => origin.value !== null);
const gpsFailure = computed(
  () => locationStatus.value === 'denied' || locationStatus.value === 'unavailable',
);
const gpsMessage = computed(() =>
  locationStatus.value === 'denied' ? fr.explore.gpsDenied : fr.explore.gpsUnavailable,
);
const originLabel = computed(() =>
  originSource.value === 'gps' ? fr.explore.aroundMe : fr.explore.aroundMap,
);
const resultSummary = computed(() => {
  const count = results.value.length;
  return count <= 1
    ? fr.explore.resultCountOne.replace('{count}', String(count))
    : fr.explore.resultCountMany.replace('{count}', String(count));
});
const emptyMessage = computed(() => {
  const km = String(radiusKm.value);
  const trimmedQuery = query.value.trim();
  return trimmedQuery
    ? fr.explore.emptyWithQuery.replace('{query}', trimmedQuery).replace('{km}', km)
    : fr.explore.empty.replace('{km}', km);
});

function handleSelectGps() {
  void requestLocation();
}

function handleSelectMapCenter() {
  void useMapCenter();
}

function handleQueryInput(event: Event) {
  setQuery((event.target as HTMLInputElement).value);
}

function handleRadiusChange(event: Event) {
  setRadiusKm(Number((event.target as HTMLSelectElement).value) as PoiRadiusKm);
}

function clearQuery() {
  setQuery('');
}

function widenRadius() {
  setRadiusKm(50);
}

function navigateToMap() {
  if (router.currentRoute.value.path !== '/tabs/carte') {
    void router.push('/tabs/carte');
  }
}

function showResultsOnMap() {
  if (status.value !== 'results' || results.value.length === 0) return;
  mapState.setPoiResults(results.value, origin.value);
  navigateToMap();
}

// Les résultats sont publiés dans l'état partagé pour être affichés comme repères
// sur la carte ; aucune liste n'est rendue dans Explorer.
watch(
  [status, results, origin],
  ([nextStatus, nextResults, nextOrigin]) => {
    if (nextStatus === 'results' && nextResults.length > 0) {
      mapState.setPoiResults(nextResults, nextOrigin);
    } else {
      mapState.clearPoiResults();
    }
  },
);

// Une recherche réseau terminée bascule directement sur la carte pour montrer
// les repères ; les filtrages locaux (rayon, texte) mettent à jour les repères
// sans quitter Explorer tant que l'utilisateur n'a pas relancé de requête.
watch(status, (nextStatus, previousStatus) => {
  if (
    nextStatus === 'results' &&
    previousStatus === 'loading' &&
    results.value.length > 0
  ) {
    mapState.setPoiResults(results.value, origin.value);
    navigateToMap();
  }
});

function handleOnline() {
  const online = navigator.onLine;
  isOnline.value = online;
  mapState.setNetworkOnline(online);
  if (online && status.value === 'error' && origin.value) {
    retry();
  }
}

function handleOffline() {
  isOnline.value = false;
  mapState.setNetworkOnline(false);
}

onMounted(() => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  isOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true;
});

onBeforeUnmount(() => {
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  dispose();
});
</script>

<template>
  <IonPage>
    <IonContent :fullscreen="false">
      <div class="explore-wrap">
        <div class="explore-inner">
          <header class="explore-header">
            <div class="explore-title-row">
              <div class="explore-icon" aria-hidden="true">
                <Fuel :size="24" />
              </div>
              <div class="explore-heading">
                <span class="eyebrow">{{ fr.explore.eyebrow }}</span>
                <h1>{{ fr.explore.title }}</h1>
              </div>
            </div>
            <p class="explore-subtitle">{{ fr.explore.subtitle }}</p>
          </header>

          <section class="surface explore-section" aria-labelledby="explore-category-title">
            <h2 id="explore-category-title" class="section-title">{{ fr.explore.categoryLabel }}</h2>
            <div class="category-row">
              <button
                type="button"
                class="category-chip category-chip--active"
                aria-pressed="true"
              >
                <Fuel :size="16" aria-hidden="true" />
                <span>{{ fr.explore.categoryFuel }}</span>
              </button>
            </div>
            <p class="explore-hint">{{ fr.explore.categoryNote }}</p>
          </section>

          <section class="surface explore-section" aria-labelledby="explore-location-title">
            <h2 id="explore-location-title" class="section-title">
              {{ fr.explore.locationTitle }}
            </h2>

            <template v-if="!hasOrigin">
              <p class="explore-hint">{{ fr.explore.locationDescription }}</p>
              <div v-if="gpsFailure" class="fr-notice-warn explore-gps-warning" role="status">
                <LocateFixed :size="16" aria-hidden="true" />
                <span>{{ gpsMessage }}</span>
              </div>
              <div class="explore-actions">
                <button
                  type="button"
                  class="btn btn-primary"
                  :disabled="locationStatus === 'locating'"
                  @click="handleSelectGps"
                >
                  <span
                    v-if="locationStatus === 'locating'"
                    class="spinner"
                    aria-hidden="true"
                  />
                  <LocateFixed v-else :size="16" aria-hidden="true" />
                  <span>
                    {{ locationStatus === 'locating' ? fr.explore.locating : fr.explore.useMyLocation }}
                  </span>
                </button>
                <button type="button" class="btn btn-secondary" @click="handleSelectMapCenter">
                  <MapIcon :size="16" aria-hidden="true" />
                  <span>{{ fr.explore.useMapCenter }}</span>
                </button>
              </div>
            </template>

            <template v-else>
              <div class="origin-row">
                <span class="badge origin-badge">
                  <LocateFixed v-if="originSource === 'gps'" :size="12" aria-hidden="true" />
                  <MapIcon v-else :size="12" aria-hidden="true" />
                  <span>{{ originLabel }}</span>
                </span>
                <button type="button" class="btn btn-ghost btn-sm" @click="resetOrigin">
                  {{ fr.explore.changeLocation }}
                </button>
              </div>

              <div class="explore-controls">
                <div class="explore-search">
                  <label class="sr-only" for="explore-search-input">
                    {{ fr.explore.searchAriaLabel }}
                  </label>
                  <Search class="explore-search-icon" :size="16" aria-hidden="true" />
                  <input
                    id="explore-search-input"
                    type="search"
                    class="explore-search-input"
                    :value="query"
                    :placeholder="fr.explore.searchPlaceholder"
                    autocomplete="off"
                    @input="handleQueryInput"
                  />
                </div>
                <div class="explore-radius">
                  <label class="radius-label" for="explore-radius-select">
                    {{ fr.explore.radiusLabel }}
                  </label>
                  <select
                    id="explore-radius-select"
                    class="explore-select"
                    :value="String(radiusKm)"
                    :aria-label="fr.explore.radiusAriaLabel"
                    @change="handleRadiusChange"
                  >
                    <option v-for="km in POI_RADIUS_OPTIONS_KM" :key="km" :value="String(km)">
                      {{ fr.explore.radiusOption.replace('{km}', String(km)) }}
                    </option>
                  </select>
                </div>
              </div>
            </template>
          </section>

          <div v-if="!isOnline" class="fr-notice-warn explore-offline" role="status">
            <WifiOff :size="16" aria-hidden="true" />
            <span>{{ fr.explore.offlineNotice }}</span>
          </div>

          <template v-if="hasOrigin">
            <div v-if="status === 'loading'" class="explore-state" role="status">
              <span class="spinner" aria-hidden="true" />
              <span>{{ fr.explore.loading }}</span>
            </div>

            <div v-else-if="status === 'error'" class="fr-alert explore-error" role="alert">
              <AlertTriangle :size="16" aria-hidden="true" />
              <span class="explore-error-text">{{ errorMessage }}</span>
              <button type="button" class="btn btn-secondary btn-sm" @click="retry">
                <RotateCcw :size="13" aria-hidden="true" />
                <span>{{ fr.explore.retry }}</span>
              </button>
            </div>

            <div v-else-if="status === 'empty'" class="surface explore-empty" role="status">
              <Fuel :size="24" aria-hidden="true" />
              <p>{{ emptyMessage }}</p>
              <div class="explore-empty-actions">
                <button
                  v-if="radiusKm < 50"
                  type="button"
                  class="btn btn-primary btn-sm"
                  @click="widenRadius"
                >
                  {{ fr.explore.widenRadius }}
                </button>
                <button
                  v-if="query.trim()"
                  type="button"
                  class="btn btn-secondary btn-sm"
                  @click="clearQuery"
                >
                  {{ fr.explore.clearSearch }}
                </button>
              </div>
            </div>

            <template v-else-if="status === 'results'">
              <div class="surface explore-results">
                <div class="explore-results-info">
                  <div class="explore-results-icon" aria-hidden="true">
                    <MapPin :size="18" />
                  </div>
                  <div class="explore-results-text">
                    <p class="explore-count" aria-live="polite">{{ resultSummary }}</p>
                    <p class="explore-results-hint">{{ fr.explore.resultsOnMapHint }}</p>
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" @click="showResultsOnMap">
                  <MapPin :size="14" aria-hidden="true" />
                  <span>{{ fr.explore.showOnMap }}</span>
                </button>
              </div>
            </template>

          </template>

          <p class="explore-data-note">
            {{ fr.explore.dataNoticePlacesPrefix
            }}<a
              :href="DATA_SOURCES.openStreetMapCopyright.url"
              target="_blank"
              rel="noopener noreferrer"
            >{{ fr.dataSources.openStreetMapContributors }}</a
            >{{ fr.explore.dataNoticePlacesVia
            }}<a :href="DATA_SOURCES.photon.url" target="_blank" rel="noopener noreferrer">{{
              fr.dataSources.photon
            }}</a
            >{{ fr.explore.dataNoticePlacesOr
            }}<a :href="DATA_SOURCES.nominatim.url" target="_blank" rel="noopener noreferrer">{{
              fr.dataSources.nominatim
            }}</a
            >{{ fr.explore.dataNoticeMapPrefix
            }}<a :href="DATA_SOURCES.openFreeMap.url" target="_blank" rel="noopener noreferrer">{{
              fr.dataSources.openFreeMap
            }}</a
            >{{ fr.explore.dataNoticeMapCopyright
            }}<a :href="DATA_SOURCES.openMapTiles.url" target="_blank" rel="noopener noreferrer">{{
              fr.dataSources.openMapTiles
            }}</a
            >{{ fr.explore.dataNoticeMapData
            }}<a :href="DATA_SOURCES.openStreetMap.url" target="_blank" rel="noopener noreferrer">{{
              fr.dataSources.openStreetMap
            }}</a
            >{{ fr.explore.dataNoticeEnd }}
          </p>
        </div>
      </div>
    </IonContent>
  </IonPage>
</template>

<style scoped>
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

.explore-wrap {
  min-height: 100%;
  padding: 20px 16px calc(28px + env(safe-area-inset-bottom));
  background: radial-gradient(ellipse at top, #eef7f4, var(--canvas));
}

.explore-inner {
  width: min(760px, 100%);
  margin: 0 auto;
  display: grid;
  gap: 14px;
  min-width: 0;
}

.explore-header {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.explore-title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.explore-icon {
  width: 48px;
  height: 48px;
  border-radius: 15px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.explore-heading {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.explore-heading h1 {
  margin: 0;
  font-size: 23px;
  line-height: 1.15;
  letter-spacing: -0.4px;
  font-weight: 750;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.explore-subtitle {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.explore-section {
  padding: 16px;
  display: grid;
  gap: 10px;
  min-width: 0;
}

.section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.category-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.category-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 650;
}

.category-chip--active {
  background: var(--primary-soft);
  border-color: var(--primary);
  color: var(--primary-strong);
}

.explore-hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.explore-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.explore-gps-warning,
.explore-offline {
  align-items: flex-start;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.origin-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.origin-badge {
  white-space: normal;
  overflow-wrap: anywhere;
}

.explore-controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  align-items: end;
  min-width: 0;
}

.explore-search {
  position: relative;
  min-width: 0;
}

.explore-search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--muted);
  pointer-events: none;
}

.explore-search-input {
  width: 100%;
  min-width: 0;
  height: 42px;
  padding: 8px 12px 8px 36px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--ink);
  font-size: 14px;
}

.explore-radius {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.radius-label {
  font-size: 11px;
  font-weight: 650;
  color: var(--muted);
}

.explore-select {
  height: 42px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  padding: 0 10px;
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 600;
}

.explore-state {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 13px;
  color: var(--muted);
}

.explore-error {
  align-items: flex-start;
  flex-wrap: wrap;
}

.explore-error-text {
  flex: 1 1 180px;
  min-width: 0;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.explore-empty {
  padding: 22px 16px;
  display: grid;
  justify-items: center;
  gap: 10px;
  text-align: center;
  color: var(--muted);
}

.explore-empty p {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.explore-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.explore-results {
  padding: 14px;
  display: grid;
  gap: 12px;
  min-width: 0;
}

.explore-results-info {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.explore-results-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.explore-results-text {
  min-width: 0;
  display: grid;
  gap: 4px;
}

.explore-count {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.explore-results-hint {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.explore-results .btn {
  justify-self: start;
  max-width: 100%;
  white-space: normal;
}

.explore-data-note {
  margin: 2px 2px 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted);
  text-align: center;
  overflow-wrap: anywhere;
}

.explore-data-note a {
  color: inherit;
  text-decoration: underline;
}

@media (max-width: 560px) {
  .explore-wrap {
    padding: 16px 12px calc(24px + env(safe-area-inset-bottom));
  }

  .explore-controls {
    grid-template-columns: minmax(0, 1fr);
  }

  .explore-radius {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .explore-select {
    width: 100%;
  }
}
</style>
