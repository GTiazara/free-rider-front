<script setup lang="ts">
import { computed, type Component } from 'vue';
import {
  Bike,
  Car,
  CircleDollarSign,
  Crosshair,
  Footprints,
  Gauge,
  LocateFixed,
  Navigation,
  Play,
  RotateCcw,
  Ship,
  Signpost,
  TrafficCone,
  X,
} from 'lucide-vue-next';
import { DATA_SOURCES } from '@/config/dataSources';
import { fr } from '@/i18n/fr';
import {
  ROUTE_AVOID_KEYS_BY_PROFILE,
  isRouteTrafficApplicable,
  type RouteAvoidKey,
  type RouteAvoidOptions,
  type RouteDestination,
  type RouteOption,
  type RouteOriginMode,
  type RouteProfile,
  type RouteStatus,
} from '@/types/routing';
import { formatDistance, formatDuration, formatEta } from '@/utils/formatters';

const props = defineProps<{
  destination: RouteDestination;
  status: RouteStatus;
  profile: RouteProfile;
  avoidOptions: RouteAvoidOptions;
  traffic: boolean;
  routes: readonly RouteOption[];
  selectedRouteId: string | null;
  originMode: RouteOriginMode;
  hasUserLocation: boolean;
  errorMessage: string;
  sourceNotice?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'select-profile', profile: RouteProfile): void;
  (e: 'set-avoid', key: RouteAvoidKey, enabled: boolean): void;
  (e: 'set-traffic', enabled: boolean): void;
  (e: 'select-origin', mode: RouteOriginMode): void;
  (e: 'select-route', routeId: string): void;
  (e: 'start-navigation'): void;
  (e: 'simulate-navigation'): void;
  (e: 'retry'): void;
}>();

interface ProfileOption {
  value: RouteProfile;
  icon: Component;
}

const profileOptions: readonly ProfileOption[] = [
  { value: 'car', icon: Car },
  { value: 'motorcycle', icon: Gauge },
  { value: 'bicycle', icon: Bike },
  { value: 'pedestrian', icon: Footprints },
];

interface AvoidOption {
  key: RouteAvoidKey;
  icon: Component;
  label: string;
  ariaLabel: string;
}

const avoidOptionDefs: readonly AvoidOption[] = [
  {
    key: 'avoidHighways',
    icon: Signpost,
    label: fr.routing.avoid.highways,
    ariaLabel: fr.routing.avoid.highwaysAriaLabel,
  },
  {
    key: 'avoidTolls',
    icon: CircleDollarSign,
    label: fr.routing.avoid.tolls,
    ariaLabel: fr.routing.avoid.tollsAriaLabel,
  },
  {
    key: 'avoidFerries',
    icon: Ship,
    label: fr.routing.avoid.ferries,
    ariaLabel: fr.routing.avoid.ferriesAriaLabel,
  },
];

const availableAvoidOptions = computed(() => {
  const applicableKeys = ROUTE_AVOID_KEYS_BY_PROFILE[props.profile];
  return avoidOptionDefs.filter(option => applicableKeys.includes(option.key));
});

const profileLabels = computed(() => fr.routing.profiles[props.profile] ?? '');
const trafficApplicable = computed(() => isRouteTrafficApplicable(props.profile));

function toggleAvoidOption(option: AvoidOption) {
  emit('set-avoid', option.key, !props.avoidOptions[option.key]);
}
const feedbackMessage = computed(() => {
  if (props.status === 'empty') return props.errorMessage || fr.routing.errorNoRoute;
  if (props.status === 'error') return props.errorMessage || fr.routing.errorServer;
  return '';
});

function routeTitle(index: number): string {
  return index === 0 ? fr.routing.primary : `${fr.routing.alternate} ${index}`;
}
</script>

<template>
  <section
    class="hud-card route-planner"
    role="region"
    aria-labelledby="route-planner-title"
  >
    <div class="sheet-handle" aria-hidden="true" />

    <header class="route-header">
      <div class="route-destination">
        <div class="route-meta">
          <span class="eyebrow">{{ fr.routing.eyebrow }}</span>
          <span class="badge neutral route-profile-badge">{{ profileLabels }}</span>
        </div>
        <h2 id="route-planner-title">{{ props.destination.label }}</h2>
        <p v-if="props.destination.subtitle" class="route-subtitle">
          {{ props.destination.subtitle }}
        </p>
      </div>
      <button
        type="button"
        class="icon-button sm"
        :aria-label="fr.routing.closeAriaLabel"
        @click="emit('close')"
      >
        <X :size="16" />
      </button>
    </header>

    <div class="route-controls">
      <div class="control-group">
        <span id="route-origin-label" class="control-label">{{ fr.routing.originLabel }}</span>
        <div class="origin-options" role="group" aria-labelledby="route-origin-label">
          <button
            v-if="props.hasUserLocation"
            type="button"
            class="option-btn route-origin-btn"
            :class="{ active: props.originMode === 'user' }"
            :aria-pressed="props.originMode === 'user'"
            @click="emit('select-origin', 'user')"
          >
            <LocateFixed :size="14" aria-hidden="true" />
            <span>{{ fr.routing.originUser }}</span>
          </button>
          <button
            type="button"
            class="option-btn route-origin-btn"
            :class="{ active: props.originMode === 'center' }"
            :aria-pressed="props.originMode === 'center'"
            @click="emit('select-origin', 'center')"
          >
            <Crosshair :size="14" aria-hidden="true" />
            <span>{{ fr.routing.originCenter }}</span>
          </button>
        </div>
      </div>

      <div class="control-group">
        <span id="route-profile-label" class="control-label">{{ fr.routing.profileLabel }}</span>
        <div class="profile-options" role="group" aria-labelledby="route-profile-label">
          <button
            v-for="option in profileOptions"
            :key="option.value"
            type="button"
            class="option-btn profile-btn route-profile-btn"
            :class="{ active: props.profile === option.value }"
            :aria-pressed="props.profile === option.value"
            @click="emit('select-profile', option.value)"
          >
            <component :is="option.icon" :size="16" aria-hidden="true" />
            <span>{{ fr.routing.profiles[option.value] }}</span>
          </button>
        </div>
      </div>

      <div v-if="availableAvoidOptions.length > 0" class="control-group route-avoid-group">
        <span id="route-avoid-label" class="control-label">{{ fr.routing.avoid.label }}</span>
        <div class="avoid-options" role="group" aria-labelledby="route-avoid-label">
          <button
            v-for="option in availableAvoidOptions"
            :key="option.key"
            type="button"
            class="option-btn route-avoid-btn"
            :class="{ active: props.avoidOptions[option.key] }"
            :aria-label="option.ariaLabel"
            :aria-pressed="props.avoidOptions[option.key]"
            :data-avoid="option.key"
            @click="toggleAvoidOption(option)"
          >
            <component :is="option.icon" :size="14" aria-hidden="true" />
            <span>{{ option.label }}</span>
          </button>
        </div>
      </div>

      <div v-if="trafficApplicable" class="control-group route-traffic-group">
        <span id="route-traffic-label" class="control-label">{{ fr.routing.traffic.label }}</span>
        <div class="avoid-options" role="group" aria-labelledby="route-traffic-label">
          <button
            type="button"
            class="option-btn route-traffic-btn"
            :class="{ active: props.traffic }"
            :aria-label="fr.routing.traffic.ariaLabel"
            :aria-pressed="props.traffic"
            @click="emit('set-traffic', !props.traffic)"
          >
            <TrafficCone :size="14" aria-hidden="true" />
            <span>{{ fr.routing.traffic.enabled }}</span>
          </button>
        </div>
      </div>
    </div>

    <p v-if="props.status === 'idle'" class="route-hint">{{ fr.routing.idleCenterHint }}</p>

    <div v-else-if="props.status === 'loading'" class="route-loading" role="status" aria-live="polite">
      <span class="spinner" aria-hidden="true" />
      <span>{{ fr.routing.loading }}</span>
    </div>

    <div
      v-else-if="props.status === 'empty' || props.status === 'error'"
      class="route-feedback"
      :class="{ 'fr-alert': props.status === 'error' }"
      :role="props.status === 'error' ? 'alert' : 'status'"
      :aria-live="props.status === 'empty' ? 'polite' : undefined"
    >
      <p class="route-feedback-text">{{ feedbackMessage }}</p>
      <button type="button" class="btn btn-secondary btn-sm route-retry" @click="emit('retry')">
        <RotateCcw :size="13" aria-hidden="true" />
        <span>{{ fr.routing.retry }}</span>
      </button>
    </div>

    <template v-else-if="props.status === 'success' && props.routes.length > 0">
      <p v-if="props.sourceNotice" class="route-source-notice" role="status">
        {{ props.sourceNotice }}
      </p>
      <div
        class="route-list"
        role="group"
        :aria-label="fr.routing.routesAriaLabel"
      >
        <button
          v-for="(route, index) in props.routes"
          :key="route.id"
          type="button"
          class="route-option"
          :class="{ selected: route.id === props.selectedRouteId }"
          :aria-pressed="route.id === props.selectedRouteId"
          @click="emit('select-route', route.id)"
        >
          <span class="route-radio" aria-hidden="true" />
          <span class="route-option-body">
            <span class="route-option-title">{{ routeTitle(index) }}</span>
            <span class="route-metrics">
              <span class="route-metric route-distance">{{ formatDistance(route.distanceMeters) }}</span>
              <span class="route-metric route-duration">{{ formatDuration(route.durationSeconds) }}</span>
              <span class="route-metric route-eta">
                {{ fr.routing.etaPrefix }} {{ formatEta(route.durationSeconds) }}
              </span>
            </span>
          </span>
        </button>
      </div>
      <div class="route-actions">
        <button
          type="button"
          class="btn btn-primary route-start-btn"
          @click="emit('start-navigation')"
        >
          <Navigation :size="16" aria-hidden="true" />
          <span>{{ fr.routing.startNavigation }}</span>
        </button>
        <button
          type="button"
          class="btn btn-secondary route-simulate-btn"
          @click="emit('simulate-navigation')"
        >
          <Play :size="15" aria-hidden="true" />
          <span>{{ fr.routing.simulateNavigation }}</span>
        </button>
      </div>
    </template>

    <p class="route-data-note">
      {{ fr.routing.dataNoticePrefix
      }}<a :href="DATA_SOURCES.valhalla.url" target="_blank" rel="noopener noreferrer">{{
        fr.dataSources.valhalla
      }}</a
      >{{ fr.routing.dataNoticeMiddle
      }}<a
        :href="DATA_SOURCES.openStreetMapCopyright.url"
        target="_blank"
        rel="noopener noreferrer"
      >{{ fr.dataSources.openStreetMapContributors }}</a
      >{{ fr.routing.dataNoticeEnd }}
    </p>
  </section>
</template>

<style scoped>
.route-planner {
  padding: 12px 16px 14px;
  display: grid;
  gap: 10px;
  max-height: min(70vh, 560px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.sheet-handle {
  display: none;
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 0 auto 2px;
}

.route-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.route-destination {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.route-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.route-destination h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.3;
  font-weight: 700;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.route-subtitle {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.route-controls {
  display: grid;
  gap: 8px;
}

.control-group {
  display: grid;
  gap: 5px;
}

.control-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.6px;
  color: var(--muted);
}

.origin-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.profile-options {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.option-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: #334155;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.2;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.option-btn:hover {
  border-color: var(--border-strong);
  background: var(--surface-2);
}

.option-btn.active {
  background: var(--primary-soft);
  border-color: var(--primary);
  color: var(--primary-strong);
}

.profile-btn {
  flex-direction: column;
  gap: 3px;
  padding: 7px 4px;
  font-size: 11.5px;
  min-width: 0;
}

.profile-btn span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.avoid-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.route-avoid-btn {
  flex: 0 1 auto;
  padding: 5px 10px;
  font-size: 12px;
  white-space: nowrap;
}

.route-source-notice {
  margin: 0;
  padding: 8px 11px;
  border-radius: 10px;
  border: 1px solid #f59e0b;
  background: #fffbeb;
  color: #92400e;
  font-size: 12.5px;
  line-height: 1.4;
  font-weight: 600;
}

.route-hint,
.route-feedback-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--text);
}

.route-hint {
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--surface-2);
  border: 1px dashed var(--border-strong);
  color: #475569;
}

.route-loading {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--primary-soft);
  color: var(--primary-strong);
  font-size: 13px;
  font-weight: 600;
}

.route-feedback {
  display: grid;
  gap: 8px;
  justify-items: start;
}

.route-feedback.fr-alert {
  display: grid;
  align-items: start;
}

.route-feedback .route-retry {
  justify-self: start;
}

.route-list {
  display: grid;
  gap: 6px;
}

.route-actions {
  display: grid;
  gap: 6px;
}

.route-data-note {
  margin: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.route-data-note a {
  color: inherit;
  text-decoration: underline;
}

.route-start-btn,
.route-simulate-btn {
  width: 100%;
}

.route-option {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 9px 10px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--surface);
  text-align: left;
  color: var(--text);
  transition: background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.route-option:hover {
  border-color: var(--border-strong);
  background: var(--surface-2);
}

.route-option.selected {
  border-color: var(--primary);
  background: var(--primary-soft);
  box-shadow: 0 0 0 1px rgba(13, 148, 136, 0.25);
}

.route-radio {
  width: 15px;
  height: 15px;
  margin-top: 2px;
  border-radius: 999px;
  border: 2px solid var(--border-strong);
  background: var(--surface);
  flex-shrink: 0;
}

.route-option.selected .route-radio {
  border-color: var(--primary);
  box-shadow: inset 0 0 0 3px var(--surface);
  background: var(--primary);
}

.route-option-body {
  display: grid;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.route-option-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}

.route-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  font-size: 12.5px;
  line-height: 1.3;
}

.route-metric {
  white-space: nowrap;
}

.route-distance,
.route-duration {
  font-weight: 650;
  color: #334155;
}

.route-eta {
  color: var(--muted);
}

@media (max-width: 767px) {
  .route-planner {
    border-radius: 20px 20px 14px 14px;
    padding: 8px 14px 10px;
    gap: 6px;
    max-height: max(220px, min(56vh, 440px, calc(100dvh - 400px)));
  }

  .sheet-handle {
    display: block;
  }

  .route-controls {
    gap: 6px;
  }

  .route-list {
    gap: 4px;
  }

  .route-option {
    padding: 7px 9px;
  }

  .route-option-body {
    gap: 2px;
  }

  .route-destination h2 {
    font-size: 15px;
  }
}
</style>
