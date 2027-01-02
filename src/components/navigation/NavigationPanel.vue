<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LocateFixed,
  Play,
  RefreshCw,
  Square,
  WifiOff,
} from 'lucide-vue-next';
import type { NavigationGpsError, NavigationStatus } from '@/composables/useNavigation';
import { fr } from '@/i18n/fr';
import type { GnssQuality, SpeedConfidence, SpeedSource } from '@/types/geo';
import {
  isOverspeeding,
  resolveDirectionCoherence,
  type NavigationState,
} from '@/utils/navigation';
import {
  normalizeSimulationTimeScale,
  SIMULATION_TIME_SCALE_OPTIONS,
} from '@/utils/navigationSimulation';
import { formatDistance, formatDuration, formatEta, formatSpeedKmh } from '@/utils/formatters';
import {
  NAVIGATION_MARKER_STYLES,
  type NavigationMarkerStyle,
  type NavigationPerspectiveMode,
} from '@/utils/navigationPresentation';

const props = withDefaults(defineProps<{
  status: NavigationStatus;
  progress: NavigationState | null;
  heading?: number | null;
  mapBearing?: number | null;
  speedMetersPerSecond: number | null;
  destinationLabel: string;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  gpsError: NavigationGpsError;
  gpsPending: boolean;
  gpsStale?: boolean;
  gnssQuality?: GnssQuality;
  /** Précision horizontale estimée par le filtre de position (mètres). */
  gnssAccuracyMeters?: number | null;
  /** Précision horizontale brute annoncée par le capteur GNSS (mètres). */
  gnssRawAccuracyMeters?: number | null;
  speedSource?: SpeedSource;
  speedConfidence?: SpeedConfidence;
  isStationary?: boolean;
  notice: string;
  rerouteError: string;
  offline: boolean;
  simulation?: boolean;
  simulationTimeScale?: number;
  markerStyle?: NavigationMarkerStyle;
  perspectiveMode?: NavigationPerspectiveMode;
}>(), {
  markerStyle: 'classic',
  perspectiveMode: '3d',
});

const emit = defineEmits<{
  (e: 'stop'): void;
  (e: 'retry-gps'): void;
  (e: 'set-simulation-time-scale', scale: number): void;
  (e: 'set-marker-style', style: NavigationMarkerStyle): void;
  (e: 'set-perspective-mode', mode: NavigationPerspectiveMode): void;
}>();

const DIAL_PANEL_ID = 'nav-dial-details';
const detailsOpen = ref(false);

const arrived = computed(() => props.status === 'arrived');
const recalculating = computed(() => props.status === 'recalculating');
const remainingMeters = computed(
  () => props.progress?.remainingMeters ?? props.routeDistanceMeters,
);
const remainingDurationSeconds = computed(
  () => props.progress?.remainingDurationSeconds ?? props.routeDurationSeconds,
);
const speedText = computed(() => formatSpeedKmh(props.speedMetersPerSecond));
const speedValueText = computed(() => {
  const speed = props.speedMetersPerSecond;
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0) {
    return fr.routing.unavailableValue;
  }
  return String(Math.round(speed * 3.6));
});
const hasSpeed = computed(() => speedValueText.value !== fr.routing.unavailableValue);
const speedAriaLabel = computed(() =>
  fr.navigation.speedValueAriaLabel.replace('{speed}', speedText.value),
);
const speedLimitKmh = computed<number | null>(() => {
  const raw =
    props.progress?.speedLimitKmh ?? props.progress?.currentStep?.speedLimitKmh;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw);
});
const speedLimitAriaLabel = computed(
  () =>
    `${fr.navigation.speedLimitLabel} : ${speedLimitKmh.value ?? 0} ${fr.navigation.speedUnit}`,
);
// Anneau du cadran de vitesse : progression relative à la limitation connue
// (ou à 130 km/h par défaut), bornée à 100 % pour rester lisible en survitesse.
const speedGaugeStyle = computed(() => {
  const speed = props.speedMetersPerSecond;
  const valid = typeof speed === 'number' && Number.isFinite(speed) && speed >= 0;
  const speedKmh = valid ? speed * 3.6 : 0;
  const limit = speedLimitKmh.value;
  const maxKmh = limit !== null ? Math.max(limit * 1.25, 30) : 130;
  const progress = valid ? Math.max(0, Math.min(100, (speedKmh / maxKmh) * 100)) : 0;
  return { '--nav-speed-progress': `${Math.round(progress)}%` };
});
const overspeed = computed(() =>
  isOverspeeding(props.speedMetersPerSecond, speedLimitKmh.value),
);
const overspeedText = computed(() => {
  const speedKmh = Math.round((props.speedMetersPerSecond ?? 0) * 3.6);
  return fr.navigation.overspeedWarning
    .replace('{speed}', String(speedKmh))
    .replace('{limit}', String(speedLimitKmh.value ?? 0));
});
const directionCoherence = computed(() =>
  resolveDirectionCoherence({
    headingDegrees: props.heading,
    routeBearingDegrees: props.progress?.routeBearingDegrees,
    mapBearingDegrees: props.mapBearing,
    speedMetersPerSecond: props.speedMetersPerSecond,
  }),
);
const coherenceStatusLabel = computed(() => {
  const d = fr.navigation.directionCoherence;
  switch (directionCoherence.value.status) {
    case 'aligned':
      return d.statusAligned;
    case 'deviating':
      return d.statusDeviating;
    case 'wrong-way':
      return d.statusWrongWay;
    default:
      return d.statusUnknown;
  }
});
const coherenceAngleLabel = computed(() => {
  const angle = directionCoherence.value.angleDegrees;
  return angle === null || !Number.isFinite(angle) ? '' : `${Math.round(angle)}°`;
});
const coherenceAriaLabel = computed(() => {
  const d = fr.navigation.directionCoherence;
  const coherence = directionCoherence.value;
  const angle = String(
    coherence.angleDegrees === null || !Number.isFinite(coherence.angleDegrees)
      ? 0
      : Math.round(coherence.angleDegrees),
  );
  const summary =
    coherence.status === 'aligned'
      ? d.summaryAligned
      : coherence.status === 'deviating'
        ? d.summaryDeviating
        : coherence.status === 'wrong-way'
          ? d.summaryWrongWay
          : d.summaryUnknown;
  return `${d.label} : ${summary.replace('{angle}', angle)}`;
});
const etaText = computed(() => formatEta(remainingDurationSeconds.value));
const showGpsError = computed(() => props.gpsError !== null);
const showGpsStale = computed(
  () => props.gpsStale === true && !showGpsError.value && !arrived.value,
);
const resolvedGnssQuality = computed<GnssQuality>(() => props.gnssQuality ?? 'none');
function formatGnssAccuracy(acc: number | null | undefined): string {
  if (typeof acc !== 'number' || !Number.isFinite(acc) || acc < 0) return '';
  return fr.navigation.gnss.accuracyValue.replace('{meters}', String(Math.round(acc)));
}
// Détail : précision filtrée (repli sur la précision brute si le filtre n'a pas encore d'estimation).
const gnssAccuracyText = computed(() =>
  formatGnssAccuracy(props.gnssAccuracyMeters ?? props.gnssRawAccuracyMeters),
);
// Notice de dégradation : la qualité du capteur est celle de la précision brute.
const gnssRawAccuracyText = computed(() =>
  formatGnssAccuracy(props.gnssRawAccuracyMeters ?? props.gnssAccuracyMeters),
);
const gnssQualityLabel = computed(() => fr.navigation.gnss.quality[resolvedGnssQuality.value]);
const speedSourceLabel = computed(
  () => fr.navigation.gnss.speedSource[props.speedSource ?? 'none'],
);
const showGnssPoor = computed(
  () =>
    resolvedGnssQuality.value === 'poor' &&
    !props.simulation &&
    !arrived.value &&
    !showGpsError.value &&
    !showGpsStale.value,
);
const gnssPoorText = computed(() =>
  fr.navigation.gnss.poorNotice.replace(
    '{accuracy}',
    gnssRawAccuracyText.value || fr.routing.unavailableValue,
  ),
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
const showSimulation = computed(() => props.simulation === true && !arrived.value);
const currentSimulationTimeScale = computed(() =>
  normalizeSimulationTimeScale(props.simulationTimeScale),
);
const markerStyleOptions = NAVIGATION_MARKER_STYLES.map(style => ({
  value: style,
  label: fr.navigation.markerStyles[style],
}));
const simulationTimeScaleOptions = SIMULATION_TIME_SCALE_OPTIONS.map(scale => ({
  value: scale,
  label:
    scale === 1
      ? fr.navigation.simulation.timeScaleRealtimeOption
      : fr.navigation.simulation.timeScaleOption.replace('{scale}', String(scale)),
}));
const hasNotices = computed(
  () =>
    overspeed.value ||
    showGpsError.value ||
    showGpsStale.value ||
    showGnssPoor.value ||
    showWaitingGps.value ||
    recalculating.value ||
    showOfflineNotice.value ||
    showRerouteError.value ||
    Boolean(separateNotice.value) ||
    showSimulation.value,
);

watch(arrived, value => {
  if (value) detailsOpen.value = false;
});

function handleStop() {
  detailsOpen.value = false;
  emit('stop');
}

function handleMarkerStyleChange(event: Event) {
  const target = event.target as HTMLSelectElement | null;
  if (!target) return;
  const style = target.value as NavigationMarkerStyle;
  if (NAVIGATION_MARKER_STYLES.includes(style)) emit('set-marker-style', style);
}

function togglePerspective() {
  emit('set-perspective-mode', props.perspectiveMode === '3d' ? '2d' : '3d');
}

function handleSimulationTimeScaleChange(event: Event) {
  const target = event.target as HTMLSelectElement | null;
  if (!target) return;
  const parsed = Number(target.value);
  emit('set-simulation-time-scale', normalizeSimulationTimeScale(parsed));
}
</script>

<template>
  <section
    class="nav-panel"
    :class="{ 'nav-panel--arrived': arrived }"
    role="region"
    :aria-label="fr.navigation.panelAriaLabel"
  >
    <template v-if="arrived">
      <div class="hud-card nav-arrived">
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
      <div v-if="hasNotices" class="nav-notices">
        <div v-if="showSimulation" class="nav-notice nav-simulation" role="status" aria-live="polite">
          <Play :size="13" aria-hidden="true" />
          <span class="nav-notice-text">{{ fr.navigation.simulation.active }}</span>
          <select
            class="nav-simulation-scale"
            :value="String(currentSimulationTimeScale)"
            :aria-label="fr.navigation.simulation.timeScaleAriaLabel"
            :title="fr.navigation.simulation.timeScaleAriaLabel"
            @change="handleSimulationTimeScaleChange"
          >
            <option v-for="option in simulationTimeScaleOptions" :key="option.value" :value="String(option.value)">
              {{ option.label }}
            </option>
          </select>
        </div>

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

        <div v-if="showGnssPoor" class="nav-notice nav-gnss-poor" role="status" aria-live="polite">
          <LocateFixed :size="15" aria-hidden="true" />
          <span class="nav-notice-text">{{ gnssPoorText }}</span>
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

      <div class="nav-bottom">
        <div
          class="nav-speed-cluster"
          role="group"
          :aria-label="fr.navigation.speedClusterAriaLabel"
        >
          <div
            class="nav-speed"
            :class="{ 'nav-speed--overspeed': overspeed }"
            :style="speedGaugeStyle"
            :data-gnss-quality="resolvedGnssQuality"
            :data-speed-source="props.speedSource ?? 'none'"
            role="img"
            :aria-label="speedAriaLabel"
          >
            <span class="nav-speed-value">{{ speedValueText }}</span>
            <template v-if="hasSpeed"
              >{{ ' ' }}<span class="nav-speed-unit">{{ fr.navigation.speedUnit }}</span></template
            >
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
        </div>

        <div class="nav-dock">
          <section
            v-show="detailsOpen"
            :id="DIAL_PANEL_ID"
            class="hud-card nav-dial-panel"
            role="region"
            :aria-label="fr.navigation.dialDetailsAriaLabel"
          >
            <div class="nav-detail-grid">
              <div class="nav-detail-item">
                <span class="nav-metric-label">{{ fr.navigation.remainingDistanceLabel }}</span>
                <span class="nav-metric-value nav-remaining-distance">
                  {{ formatDistance(remainingMeters) }}
                </span>
              </div>
              <div class="nav-detail-item">
                <span class="nav-metric-label">{{ fr.navigation.etaLabel }}</span>
                <span class="nav-metric-value nav-eta">{{ etaText }}</span>
              </div>
            </div>

            <p class="nav-destination">
              <span class="nav-destination-label">{{ fr.navigation.destinationLabel }} :</span>
              {{ props.destinationLabel }}
            </p>

            <div class="nav-presentation-controls">
              <label class="nav-presentation-field">
                <span>{{ fr.navigation.markerStyleLabel }}</span>
                <select
                  :value="props.markerStyle"
                  :aria-label="fr.navigation.markerStyleLabel"
                  @change="handleMarkerStyleChange"
                >
                  <option v-for="option in markerStyleOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </option>
                </select>
              </label>
              <button
                type="button"
                class="nav-perspective-toggle"
                :aria-pressed="props.perspectiveMode === '3d'"
                :aria-label="props.perspectiveMode === '3d' ? fr.navigation.switchTo2d : fr.navigation.switchTo3d"
                @click="togglePerspective"
              >
                {{ props.perspectiveMode === '3d' ? fr.navigation.perspective3d : fr.navigation.perspective2d }}
              </button>
            </div>

            <div
              class="nav-coherence-detail"
              :class="`nav-coherence--${directionCoherence.status}`"
            >
              <span class="nav-metric-label">{{ fr.navigation.directionCoherence.label }}</span>
              <span class="nav-coherence-detail-value">
                <span class="nav-coherence-detail-status">{{ coherenceStatusLabel }}</span>
                <span v-if="coherenceAngleLabel" class="nav-coherence-detail-angle">
                  · {{ coherenceAngleLabel }}
                </span>
              </span>
              <span class="nav-coherence-legend" aria-hidden="true">
                <span class="nav-coherence-legend-item">
                  <i class="nav-coherence-swatch nav-coherence-swatch--user" />
                  {{ fr.navigation.directionCoherence.userLegend }}
                </span>
                <span class="nav-coherence-legend-item">
                  <i class="nav-coherence-swatch nav-coherence-swatch--route" />
                  {{ fr.navigation.directionCoherence.routeLegend }}
                </span>
              </span>
            </div>

            <div
              class="nav-gnss-detail"
              :class="`nav-gnss-detail--${resolvedGnssQuality}`"
            >
              <span class="nav-metric-label">{{ fr.navigation.gnss.label }}</span>
              <span class="nav-gnss-value">
                <span class="nav-gnss-dot" aria-hidden="true" />
                <span>{{ gnssQualityLabel }}</span>
                <span v-if="gnssAccuracyText" class="nav-gnss-accuracy">{{ gnssAccuracyText }}</span>
              </span>
              <span class="nav-metric-label">{{ fr.navigation.gnss.speedSourceLabel }}</span>
              <span class="nav-gnss-source">
                {{ speedSourceLabel }}
                <template v-if="props.isStationary"> · {{ fr.navigation.gnss.stationary }}</template>
              </span>
            </div>

            <button type="button" class="btn btn-secondary btn-sm nav-stop-btn" @click="handleStop">
              <Square :size="12" aria-hidden="true" />
              <span>{{ fr.navigation.stop }}</span>
            </button>
          </section>

          <div class="hud-card nav-bar nav-summary">
            <div
              class="nav-coherence"
              :class="`nav-coherence--${directionCoherence.status}`"
              :data-status="directionCoherence.status"
              role="img"
              :aria-label="coherenceAriaLabel"
              :title="coherenceAriaLabel"
            >
              <svg
                class="nav-coherence-dial"
                viewBox="0 0 40 40"
                aria-hidden="true"
                focusable="false"
              >
                <circle class="nav-coherence-ring" cx="20" cy="20" r="18.4" />
                <g
                  v-if="directionCoherence.routeArrowDegrees !== null"
                  class="nav-coherence-route"
                  :style="{ transform: `rotate(${directionCoherence.routeArrowDegrees}deg)` }"
                >
                  <path d="M20 32 V8" />
                  <path d="M14.5 13.5 L20 7.5 L25.5 13.5" />
                </g>
                <g
                  v-if="directionCoherence.userArrowDegrees !== null"
                  class="nav-coherence-user"
                  :style="{ transform: `rotate(${directionCoherence.userArrowDegrees}deg)` }"
                >
                  <path d="M20 8 L24.8 22 L20 19.6 L15.2 22 Z" />
                </g>
                <circle
                  v-if="directionCoherence.status === 'unknown'"
                  class="nav-coherence-idle"
                  cx="20"
                  cy="20"
                  r="2.4"
                />
              </svg>
            </div>

            <div class="nav-metric nav-time-metric">
              <span class="nav-metric-label">{{ fr.navigation.remainingDurationLabel }}</span>
              <span class="nav-metric-value nav-remaining-duration">
                {{ formatDuration(remainingDurationSeconds) }}
              </span>
            </div>

            <button
              type="button"
              class="nav-dial-toggle"
              :aria-expanded="detailsOpen ? 'true' : 'false'"
              :aria-controls="DIAL_PANEL_ID"
              :aria-label="
                detailsOpen ? fr.navigation.dialCloseAriaLabel : fr.navigation.dialOpenAriaLabel
              "
              @click="detailsOpen = !detailsOpen"
            >
              <ChevronDown v-if="detailsOpen" :size="20" aria-hidden="true" />
              <ChevronUp v-else :size="20" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.nav-panel {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: 100%;
  pointer-events: none;
}

.nav-panel > * {
  pointer-events: auto;
}

.nav-panel--arrived {
  align-items: center;
}

.nav-bottom {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
  pointer-events: none;
}

/* Cadrans ronds en bas à gauche : compteur de vitesse + limitation. */
.nav-speed-cluster {
  flex-shrink: 0;
  display: flex;
  align-items: flex-end;
  gap: 12px;
  padding: 4px 0 0 4px;
  pointer-events: auto;
}

.nav-speed {
  --nav-speed-progress: 0%;
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 82px;
  height: 82px;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 28%, rgba(45, 212, 191, 0.35), transparent 58%),
    linear-gradient(155deg, #0f172a 0%, #134e4a 100%);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #f8fafc;
  box-shadow:
    0 12px 28px rgba(15, 23, 42, 0.34),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
  text-align: center;
  transition: box-shadow 0.2s ease, background 0.2s ease;
}

.nav-speed::before {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  background: conic-gradient(
    from 210deg,
    #14b8a6 0%,
    #5eead4 var(--nav-speed-progress),
    rgba(255, 255, 255, 0.2) var(--nav-speed-progress),
    rgba(255, 255, 255, 0.14) 100%
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px));
  pointer-events: none;
}

.nav-speed-value {
  font-size: 24px;
  font-weight: 850;
  line-height: 1;
  letter-spacing: -0.5px;
  font-variant-numeric: tabular-nums;
}

.nav-speed-unit {
  margin-top: 2px;
  font-size: 9px;
  font-weight: 750;
  line-height: 1;
  letter-spacing: 0.8px;
  text-transform: uppercase;
  color: rgba(204, 251, 241, 0.92);
}

.nav-speed--overspeed {
  background:
    radial-gradient(circle at 50% 28%, rgba(251, 113, 133, 0.38), transparent 58%),
    linear-gradient(155deg, #3b0a16 0%, #881337 100%);
  box-shadow:
    0 12px 30px rgba(190, 18, 60, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
}

.nav-speed--overspeed::before {
  background: conic-gradient(
    from 210deg,
    #f43f5e 0%,
    #fda4af var(--nav-speed-progress),
    rgba(255, 255, 255, 0.2) var(--nav-speed-progress),
    rgba(255, 255, 255, 0.14) 100%
  );
}

.nav-speed-limit {
  position: relative;
  display: grid;
  place-items: center;
  width: 62px;
  height: 62px;
  margin-bottom: 2px;
  border-radius: 50%;
  background: #ffffff;
  color: var(--ink);
  box-shadow:
    0 10px 24px rgba(15, 23, 42, 0.28),
    0 0 0 1px rgba(15, 23, 42, 0.06);
  transition: box-shadow 0.18s ease;
}

.nav-speed-limit-sign {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  border: 6px solid #dc2626;
  background: radial-gradient(circle at 50% 32%, #ffffff 0%, #f1f5f9 100%);
  color: #0f172a;
  font-size: 20px;
  font-weight: 850;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  box-shadow: inset 0 0 0 1px rgba(220, 38, 38, 0.18);
}

.nav-speed-limit-text {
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

.nav-speed-limit--exceeded {
  box-shadow:
    0 0 0 4px rgba(244, 63, 94, 0.22),
    0 12px 28px rgba(190, 18, 60, 0.4);
  animation: nav-limit-pulse 1.4s ease-in-out infinite;
}

.nav-speed-limit--exceeded .nav-speed-limit-sign {
  border-color: #e11d48;
  color: #be123c;
}

@keyframes nav-limit-pulse {
  0%,
  100% {
    box-shadow:
      0 0 0 4px rgba(244, 63, 94, 0.18),
      0 12px 28px rgba(190, 18, 60, 0.32);
  }
  50% {
    box-shadow:
      0 0 0 8px rgba(244, 63, 94, 0.08),
      0 12px 30px rgba(190, 18, 60, 0.45);
  }
}

.nav-dock {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  flex: 1;
  min-width: 0;
  pointer-events: auto;
}

.nav-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  padding: 6px 7px 6px 12px;
  border-radius: 16px;
}

/* Indicateur léger de cohérence : cap utilisateur (flèche pleine) et
   direction recommandée par l'itinéraire (flèche fine) dans le repère carte. */
.nav-coherence {
  --coherence-color: #94a3b8;
  --coherence-bg: rgba(255, 255, 255, 0.7);
  --coherence-border: rgba(148, 163, 184, 0.32);
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: var(--coherence-bg);
  border: 1px solid var(--coherence-border);
  color: var(--coherence-color);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.75);
  transition:
    background 0.2s ease,
    border-color 0.2s ease;
}

.nav-coherence--aligned {
  --coherence-color: #0d9488;
  --coherence-bg: rgba(240, 253, 250, 0.88);
  --coherence-border: rgba(13, 148, 136, 0.28);
}

.nav-coherence--deviating {
  --coherence-color: #d97706;
  --coherence-bg: rgba(255, 251, 235, 0.9);
  --coherence-border: rgba(217, 119, 6, 0.3);
}

.nav-coherence--wrong-way {
  --coherence-color: #e11d48;
  --coherence-bg: rgba(255, 241, 242, 0.92);
  --coherence-border: rgba(225, 29, 72, 0.34);
}

.nav-coherence-dial {
  width: 100%;
  height: 100%;
  overflow: visible;
}

.nav-coherence-ring {
  fill: none;
  stroke: var(--coherence-color);
  stroke-width: 1.1;
  opacity: 0.28;
}

.nav-coherence-route,
.nav-coherence-user {
  transform-box: view-box;
  transform-origin: 20px 20px;
  transition: transform 0.25s ease;
}

.nav-coherence-route {
  color: #64748b;
}

.nav-coherence-route path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
}

.nav-coherence-user {
  color: var(--coherence-color);
}

.nav-coherence-user path {
  fill: currentColor;
}

.nav-coherence-idle {
  fill: #cbd5e1;
}

.nav-coherence-detail {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 2px 8px;
  font-size: 11.5px;
  line-height: 1.3;
}

.nav-coherence-detail-value {
  min-width: 0;
  font-weight: 750;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.nav-coherence-detail-angle {
  color: var(--muted);
  font-weight: 650;
}

.nav-coherence-legend {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 10.5px;
  font-weight: 650;
  color: var(--muted);
}

.nav-coherence-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.nav-gnss-detail {
  --gnss-color: #94a3b8;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 3px 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
  font-size: 11.5px;
  line-height: 1.3;
}

.nav-gnss-detail--excellent {
  --gnss-color: #0d9488;
}

.nav-gnss-detail--good {
  --gnss-color: #16a34a;
}

.nav-gnss-detail--fair {
  --gnss-color: #d97706;
}

.nav-gnss-detail--poor {
  --gnss-color: #e11d48;
}

.nav-gnss-value,
.nav-gnss-source {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
  font-weight: 700;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.nav-gnss-accuracy {
  color: var(--muted);
  font-weight: 650;
}

.nav-gnss-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gnss-color);
  flex-shrink: 0;
}

.nav-gnss-poor {
  background: #fffbeb;
  border-color: #fde68a;
  color: #92400e;
}

.nav-coherence-swatch {
  display: inline-block;
  width: 9px;
  height: 9px;
  flex-shrink: 0;
}

.nav-coherence-swatch--user {
  border-radius: 50%;
  background: var(--coherence-color, #0d9488);
}

.nav-coherence-swatch--route {
  border-radius: 2px;
  border: 1.5px solid #64748b;
}

.nav-metric {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.nav-time-metric {
  flex-shrink: 0;
  padding: 0 2px;
}

.nav-metric-label {
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-metric-value {
  font-size: 13.5px;
  font-weight: 750;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nav-dial-toggle {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--primary);
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(13, 148, 136, 0.32);
  transition: background 0.15s ease, transform 0.15s ease;
}

.nav-dial-toggle:hover {
  background: var(--primary-strong);
}

.nav-dial-toggle[aria-expanded='true'] {
  background: var(--primary-strong);
}

.nav-dial-panel {
  display: grid;
  gap: 8px;
  width: min(270px, 100%);
  padding: 10px 12px;
  border-radius: 14px;
  animation: nav-dial-in 0.16s ease-out;
}

.nav-presentation-controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: end;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.nav-presentation-field {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.nav-presentation-field select {
  min-width: 0;
  height: 34px;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}

.nav-perspective-toggle {
  justify-self: start;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid rgba(14, 165, 233, 0.3);
  border-radius: 10px;
  background: rgba(14, 165, 233, 0.09);
  color: #075985;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
}

.nav-perspective-toggle[aria-pressed='true'] {
  background: #e0f2fe;
  border-color: #38bdf8;
}

.nav-perspective-toggle:focus-visible,
.nav-presentation-field select:focus-visible {
  outline: 3px solid rgba(14, 165, 233, 0.5);
  outline-offset: 2px;
}

@keyframes nav-dial-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.nav-detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px 14px;
  align-items: end;
}

.nav-detail-item {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.nav-detail-item .nav-eta {
  color: var(--primary-strong);
}

.nav-stop-btn {
  width: 100%;
  justify-content: center;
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
  width: min(380px, 100%);
  margin-left: auto;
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

.nav-simulation {
  background: var(--primary-soft);
  border-color: rgba(13, 148, 136, 0.25);
  color: var(--primary-strong);
}

.nav-simulation-scale {
  flex-shrink: 0;
  min-height: 28px;
  padding: 3px 6px;
  border: 1px solid rgba(13, 148, 136, 0.35);
  border-radius: 8px;
  background: #ffffff;
  color: var(--primary-strong);
  font-size: 11.5px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.nav-simulation-scale:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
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
  width: min(420px, 100%);
  padding: 10px 12px;
  border-radius: 16px;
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

@media (prefers-reduced-motion: reduce) {
  .nav-speed-limit--exceeded {
    animation: none;
  }

  .nav-coherence-route,
  .nav-coherence-user {
    transition: none;
  }
}

@media (max-width: 767px) {
  .nav-panel {
    gap: 6px;
  }

  .nav-bottom {
    gap: 8px;
  }

  .nav-speed-cluster {
    gap: 8px;
    padding-left: 3px;
  }

  .nav-speed {
    width: 72px;
    height: 72px;
  }

  .nav-speed-value {
    font-size: 21px;
  }

  .nav-speed-unit {
    font-size: 8px;
    letter-spacing: 0.6px;
  }

  .nav-speed-limit {
    width: 54px;
    height: 54px;
  }

  .nav-speed-limit-sign {
    border-width: 5px;
    font-size: 17.5px;
  }

  .nav-dock {
    gap: 6px;
  }

  .nav-summary {
    gap: 6px;
    padding: 5px 6px 5px 10px;
    border-radius: 14px;
  }

  .nav-time-metric {
    padding: 0 2px;
  }

  .nav-dial-toggle {
    width: 42px;
    height: 42px;
  }

  .nav-presentation-field {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .nav-presentation-field select {
    width: 100%;
  }

  .nav-coherence {
    width: 38px;
    height: 38px;
  }

  .nav-notices {
    width: min(380px, 100%);
  }
}
</style>
