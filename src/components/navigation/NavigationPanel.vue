<script setup lang="ts">
import { computed } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  LocateFixed,
  RefreshCw,
  Square,
  WifiOff,
} from 'lucide-vue-next';
import type { NavigationGpsError, NavigationStatus } from '@/composables/useNavigation';
import { fr } from '@/i18n/fr';
import { isOverspeeding, type NavigationState } from '@/utils/navigation';
import { formatDistance, formatDuration, formatEta, formatSpeedKmh } from '@/utils/formatters';

const props = defineProps<{
  status: NavigationStatus;
  progress: NavigationState | null;
  speedMetersPerSecond: number | null;
  destinationLabel: string;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  gpsError: NavigationGpsError;
  gpsPending: boolean;
  gpsStale?: boolean;
  notice: string;
  rerouteError: string;
  offline: boolean;
}>();

const emit = defineEmits<{
  (e: 'stop'): void;
  (e: 'retry-gps'): void;
}>();

const arrived = computed(() => props.status === 'arrived');
const recalculating = computed(() => props.status === 'recalculating');
const remainingMeters = computed(
  () => props.progress?.remainingMeters ?? props.routeDistanceMeters,
);
const remainingDurationSeconds = computed(
  () => props.progress?.remainingDurationSeconds ?? props.routeDurationSeconds,
);
const speedText = computed(() => formatSpeedKmh(props.speedMetersPerSecond));
const speedLimitKmh = computed<number | null>(() => {
  const raw = props.progress?.currentStep?.speedLimitKmh;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw);
});
const speedLimitAriaLabel = computed(
  () =>
    `${fr.navigation.speedLimitLabel} : ${speedLimitKmh.value ?? 0} ${fr.navigation.speedUnit}`,
);
const overspeed = computed(() =>
  isOverspeeding(props.speedMetersPerSecond, speedLimitKmh.value),
);
const overspeedText = computed(() => {
  const speedKmh = Math.round((props.speedMetersPerSecond ?? 0) * 3.6);
  return fr.navigation.overspeedWarning
    .replace('{speed}', String(speedKmh))
    .replace('{limit}', String(speedLimitKmh.value ?? 0));
});
const etaText = computed(() => formatEta(remainingDurationSeconds.value));
const showGpsError = computed(() => props.gpsError !== null);
const showGpsStale = computed(
  () => props.gpsStale === true && !showGpsError.value && !arrived.value,
);
const showRerouteError = computed(
  () => props.rerouteError.trim().length > 0 && !arrived.value,
);
const showOfflineNotice = computed(
  () => props.offline && !arrived.value && !showRerouteError.value,
);
const separateNotice = computed(() => {
  const value = props.notice.trim();
  if (!value) return '';
  if (
    props.gpsError &&
    (value === fr.navigation.gpsDenied || value === fr.navigation.gpsUnavailable)
  ) {
    return '';
  }
  if (showGpsStale.value && value === fr.navigation.gpsStale) return '';
  if (recalculating.value && value === fr.navigation.rerouting) return '';
  return value;
});
const showWaitingGps = computed(
  () => !props.progress && props.gpsPending && !showGpsError.value && !arrived.value,
);
</script>

<template>
  <section class="hud-card nav-panel" role="region" :aria-label="fr.navigation.panelAriaLabel">
    <div class="sheet-handle" aria-hidden="true" />

    <template v-if="arrived">
      <div class="nav-arrived">
        <span class="nav-arrived-icon" aria-hidden="true">
          <CheckCircle2 :size="22" />
        </span>
        <div class="nav-arrived-text">
          <h2>{{ fr.navigation.arrivedTitle }}</h2>
          <p>{{ props.destinationLabel }}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm nav-finish-btn" @click="emit('stop')">
          <span>{{ fr.navigation.finish }}</span>
        </button>
      </div>
    </template>

    <template v-else>
      <div class="nav-summary">
        <div class="nav-speed" :aria-label="fr.navigation.speedLabel">
          <span class="nav-speed-value">{{ speedText }}</span>
        </div>

        <div
          v-if="speedLimitKmh !== null"
          class="nav-speed-limit"
          :class="{ 'nav-speed-limit--exceeded': overspeed }"
          role="img"
          :aria-label="speedLimitAriaLabel"
        >
          <span class="nav-speed-limit-sign" aria-hidden="true">{{ speedLimitKmh }}</span>
          <span class="nav-speed-limit-text">
            {{ fr.navigation.speedLimitShort }} {{ speedLimitKmh }} {{ fr.navigation.speedUnit }}
          </span>
        </div>

        <div class="nav-metrics">
          <div class="nav-metric">
            <span class="nav-metric-label">{{ fr.navigation.remainingDistanceLabel }}</span>
            <span class="nav-metric-value nav-remaining-distance">
              {{ formatDistance(remainingMeters) }}
            </span>
          </div>
          <div class="nav-metric">
            <span class="nav-metric-label">{{ fr.navigation.remainingDurationLabel }}</span>
            <span class="nav-metric-value nav-remaining-duration">
              {{ formatDuration(remainingDurationSeconds) }}
            </span>
          </div>
          <div class="nav-metric nav-metric-eta">
            <span class="nav-metric-label">{{ fr.navigation.etaLabel }}</span>
            <span class="nav-metric-value nav-eta">{{ etaText }}</span>
          </div>
        </div>

        <button type="button" class="btn btn-secondary btn-sm nav-stop-btn" @click="emit('stop')">
          <Square :size="12" aria-hidden="true" />
          <span>{{ fr.navigation.stop }}</span>
        </button>
      </div>

      <p class="nav-destination">
        <span class="nav-destination-label">{{ fr.navigation.destinationLabel }} :</span>
        {{ props.destinationLabel }}
      </p>

      <div
        v-if="overspeed || showGpsError || showGpsStale || showWaitingGps || recalculating || showOfflineNotice || showRerouteError || separateNotice"
        class="nav-notices"
      >
        <div v-if="overspeed" class="nav-notice nav-overspeed" role="alert">
          <AlertTriangle :size="15" aria-hidden="true" />
          <span class="nav-notice-text">{{ overspeedText }}</span>
        </div>

        <div v-if="showWaitingGps" class="nav-notice nav-waiting-gps" role="status">
          <span class="spinner" aria-hidden="true" />
          <span class="nav-notice-text">{{ fr.navigation.waitingGps }}</span>
        </div>

        <div v-if="showGpsStale" class="nav-notice nav-gps-stale" role="status" aria-live="polite">
          <LocateFixed :size="15" aria-hidden="true" />
          <span class="nav-notice-text">{{ fr.navigation.gpsStale }}</span>
        </div>

        <div v-if="showGpsError" class="nav-notice nav-gps-error" role="alert">
          <LocateFixed :size="15" aria-hidden="true" />
          <span class="nav-notice-text">
            {{ props.gpsError === 'denied' ? fr.navigation.gpsDenied : fr.navigation.gpsUnavailable }}
          </span>
          <button
            type="button"
            class="btn btn-secondary btn-sm nav-retry-gps-btn"
            @click="emit('retry-gps')"
          >
            <RefreshCw :size="13" aria-hidden="true" />
            <span>{{ fr.navigation.retryGps }}</span>
          </button>
        </div>

        <div v-if="recalculating" class="nav-notice nav-rerouting" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true" />
          <span class="nav-notice-text">{{ fr.navigation.rerouting }}</span>
        </div>

        <div
          v-if="showOfflineNotice"
          class="nav-notice nav-offline-notice"
          role="status"
          aria-live="polite"
        >
          <WifiOff :size="15" aria-hidden="true" />
          <span class="nav-notice-text">{{ fr.navigation.offlineNotice }}</span>
        </div>

        <div
          v-if="showRerouteError"
          class="nav-notice nav-reroute-error"
          role="status"
          aria-live="polite"
        >
          <span class="nav-notice-text">{{ props.rerouteError }}</span>
        </div>

        <div
          v-if="separateNotice"
          class="nav-notice nav-notice-info"
          role="status"
          aria-live="polite"
        >
          <span class="nav-notice-text">{{ separateNotice }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.nav-panel {
  display: grid;
  gap: 8px;
  padding: 12px 14px 12px;
  border-radius: 18px;
}

.sheet-handle {
  display: none;
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 0 auto 0;
}

.nav-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.nav-speed {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  min-width: 68px;
  padding: 6px 8px;
  border-radius: 12px;
  background: var(--primary-soft);
  color: var(--primary-strong);
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nav-speed-value {
  line-height: 1.15;
}

.nav-speed-limit {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 4px;
  border-radius: 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--ink);
}

.nav-speed-limit-sign {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  background: #ffffff;
  border: 3.5px solid #dc2626;
  color: #111827;
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.nav-speed-limit-text {
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}

.nav-speed-limit--exceeded {
  background: var(--danger-soft);
  border-color: rgba(190, 18, 60, 0.35);
}

.nav-speed-limit--exceeded .nav-speed-limit-text {
  color: #9f1239;
}

.nav-metrics {
  display: flex;
  align-items: stretch;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.nav-metric {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.nav-metric-label {
  font-size: 9.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-metric-value {
  font-size: 14px;
  font-weight: 750;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nav-metric-eta .nav-metric-value {
  color: var(--primary-strong);
}

.nav-stop-btn {
  flex-shrink: 0;
  align-self: center;
}

.nav-destination {
  margin: 0;
  font-size: 12px;
  line-height: 1.3;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-destination-label {
  font-weight: 700;
  color: #475569;
}

.nav-notices {
  display: grid;
  gap: 6px;
}

.nav-notice {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 9px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.35;
  font-weight: 600;
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text);
}

.nav-notice-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.nav-gps-error {
  background: var(--danger-soft);
  border-color: rgba(190, 18, 60, 0.25);
  color: #9f1239;
  flex-wrap: wrap;
}

.nav-overspeed {
  background: var(--danger-soft);
  border-color: rgba(190, 18, 60, 0.35);
  color: #9f1239;
}

.nav-gps-stale {
  background: var(--accent-soft);
  border-color: rgba(245, 158, 11, 0.35);
  color: #92400e;
}

.nav-offline-notice {
  background: var(--accent-soft);
  border-color: rgba(245, 158, 11, 0.35);
  color: #92400e;
}

.nav-reroute-error {
  background: var(--danger-soft);
  border-color: rgba(190, 18, 60, 0.25);
  color: #9f1239;
}

.nav-rerouting {
  background: var(--primary-soft);
  border-color: rgba(13, 148, 136, 0.25);
  color: var(--primary-strong);
}

.nav-notice-info {
  background: var(--success-soft);
  border-color: rgba(21, 128, 61, 0.25);
  color: var(--success);
}

.nav-arrived {
  display: flex;
  align-items: center;
  gap: 10px;
}

.nav-arrived-icon {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--success-soft);
  color: var(--success);
}

.nav-arrived-text {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 1px;
}

.nav-arrived-text h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  color: var(--ink);
}

.nav-arrived-text p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-finish-btn {
  flex-shrink: 0;
}

:global(.spinner) {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 2px solid rgba(13, 148, 136, 0.25);
  border-top-color: var(--primary);
  animation: nav-panel-spin 0.8s linear infinite;
  flex-shrink: 0;
}

@keyframes nav-panel-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 767px) {
  .nav-panel {
    padding: 8px 12px 10px;
    gap: 6px;
    border-radius: 18px 18px 14px 14px;
  }

  .sheet-handle {
    display: block;
  }

  .nav-summary {
    flex-wrap: wrap;
    gap: 8px;
  }

  .nav-speed {
    min-width: 62px;
  }

  .nav-metrics {
    order: 3;
    flex-basis: 100%;
    justify-content: space-between;
    gap: 8px;
  }

  .nav-stop-btn {
    margin-left: auto;
  }
}
</style>
