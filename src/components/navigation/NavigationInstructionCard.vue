<script setup lang="ts">
import { computed, type Component } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Navigation,
  Repeat,
  RotateCw,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-vue-next';
import type { NavigationStatus } from '@/composables/useNavigation';
import { fr } from '@/i18n/fr';
import type { RouteLane } from '@/types/routing';
import type { NavigationState } from '@/utils/navigation';
import { formatDistance } from '@/utils/formatters';

const props = defineProps<{
  status: NavigationStatus;
  progress: NavigationState | null;
  voiceEnabled: boolean;
  destinationLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'toggle-voice'): void;
}>();

interface ManeuverVisual {
  icon: Component;
  roundaboutExitCount: number | null;
}

function maneuverVisual(type: number, exitCount: number | null | undefined): ManeuverVisual {
  const roundaboutExitCount = exitCount ?? null;
  switch (type) {
    case 1:
    case 2:
    case 3:
      return { icon: Navigation, roundaboutExitCount: null };
    case 4:
    case 5:
    case 6:
      return { icon: Flag, roundaboutExitCount: null };
    case 7:
    case 8:
    case 22:
      return { icon: ArrowUp, roundaboutExitCount: null };
    case 9:
    case 23:
      return { icon: CornerUpRight, roundaboutExitCount: null };
    case 10:
    case 18:
    case 20:
    case 30:
      return { icon: ArrowRight, roundaboutExitCount: null };
    case 11:
      return { icon: ArrowUpRight, roundaboutExitCount: null };
    case 12:
    case 13:
      return { icon: Undo2, roundaboutExitCount: null };
    case 14:
      return { icon: ArrowUpLeft, roundaboutExitCount: null };
    case 15:
    case 21:
    case 31:
      return { icon: ArrowLeft, roundaboutExitCount: null };
    case 16:
    case 17:
    case 19:
    case 24:
      return { icon: CornerUpLeft, roundaboutExitCount: null };
    case 25:
      return { icon: Repeat, roundaboutExitCount: null };
    case 26:
    case 27:
      return { icon: RotateCw, roundaboutExitCount };
    case 28:
    case 29:
      return { icon: Navigation, roundaboutExitCount: null };
    default:
      return { icon: ArrowUp, roundaboutExitCount: null };
  }
}

function laneIcon(lane: RouteLane): Component {
  for (const raw of lane.directions) {
    const direction = raw.toLowerCase();
    if (direction.includes('uturn') || direction.includes('u-turn')) return Undo2;
    if (direction.includes('sharp left')) return ArrowUpLeft;
    if (direction.includes('sharp right')) return ArrowUpRight;
    if (direction.includes('slight left')) return CornerUpLeft;
    if (direction.includes('slight right')) return CornerUpRight;
    if (direction.includes('left')) return ArrowLeft;
    if (direction.includes('right')) return ArrowRight;
    if (direction.includes('straight')) return ArrowUp;
  }
  return ArrowUp;
}

function laneAriaLabel(lane: RouteLane): string {
  const labels = lane.directions.map(
    direction => fr.navigation.lanes.directions[direction.toLowerCase()] ?? direction,
  );
  const summary = labels.join(', ');
  return lane.active ? `${summary}, ${fr.navigation.lanes.recommended}` : summary;
}

interface UpcomingInstruction {
  instruction: string;
  distanceMeters: number;
  visual: ManeuverVisual;
  lanes: readonly RouteLane[];
  isDestination: boolean;
}

const upcoming = computed<UpcomingInstruction | null>(() => {
  const progress = props.progress;
  if (!progress) return null;
  const next = progress.nextStep;

  if (next && next.maneuverType !== 4) {
    return {
      instruction: next.instruction,
      distanceMeters: progress.distanceToNextStepMeters,
      visual: maneuverVisual(next.maneuverType, next.roundaboutExitCount),
      lanes: next.lanes,
      isDestination: false,
    };
  }

  if (next && next.maneuverType === 4) {
    return {
      instruction: fr.navigation.towardDestination.replace(
        '{destination}',
        props.destinationLabel || fr.navigation.destinationFallback,
      ),
      distanceMeters: progress.remainingMeters,
      visual: { icon: Flag, roundaboutExitCount: null },
      lanes: next.lanes,
      isDestination: true,
    };
  }

  const fallback = progress.currentStep ?? progress.steps[0] ?? null;
  return {
    instruction: fallback?.instruction || fr.navigation.fallbackInstruction,
    distanceMeters: progress.remainingMeters,
    visual: fallback
      ? maneuverVisual(fallback.maneuverType, fallback.roundaboutExitCount)
      : { icon: Navigation, roundaboutExitCount: null },
    lanes: fallback?.lanes ?? [],
    isDestination: true,
  };
});

const roundaboutExitLabel = computed(() => {
  const count = upcoming.value?.visual.roundaboutExitCount;
  if (!count) return '';
  return fr.navigation.exitCount.replace('{count}', String(count));
});
</script>

<template>
  <section
    class="hud-card nav-card"
    role="region"
    :aria-label="fr.navigation.instructionAriaLabel"
    aria-live="polite"
  >
    <div class="nav-card-head">
      <span class="eyebrow nav-eyebrow">{{ fr.navigation.eyebrow }}</span>
      <span
        class="nav-local-processing"
        role="note"
        :title="fr.navigation.localProcessingTitle"
      >
        {{ fr.navigation.localProcessing }}
      </span>
      <span
        v-if="props.progress?.offRoute && props.status !== 'recalculating'"
        class="badge warn nav-offroute-badge"
      >
        {{ fr.navigation.offRoute }}
      </span>
      <span v-if="props.status === 'recalculating'" class="badge warn nav-recalc-badge">
        <span class="spinner" aria-hidden="true" />
        {{ fr.navigation.recalculating }}
      </span>
      <button
        type="button"
        class="icon-button sm nav-voice-btn"
        :aria-label="
          props.voiceEnabled
            ? fr.navigation.voice.muteAriaLabel
            : fr.navigation.voice.unmuteAriaLabel
        "
        :aria-pressed="props.voiceEnabled"
        @click="emit('toggle-voice')"
      >
        <Volume2 v-if="props.voiceEnabled" :size="16" aria-hidden="true" />
        <VolumeX v-else :size="16" aria-hidden="true" />
      </button>
    </div>

    <div v-if="!upcoming" class="nav-waiting" role="status">
      <span class="spinner" aria-hidden="true" />
      <span>{{ fr.navigation.waitingGps }}</span>
    </div>

    <div v-else class="nav-card-body">
      <div class="nav-maneuver-icon" :aria-label="fr.navigation.maneuverAriaLabel">
        <component :is="upcoming.visual.icon" :size="28" aria-hidden="true" />
        <span v-if="roundaboutExitLabel" class="nav-roundabout-exit">
          {{ roundaboutExitLabel }}
        </span>
      </div>
      <div class="nav-card-text">
        <div class="nav-maneuver-distance">{{ formatDistance(upcoming.distanceMeters) }}</div>
        <p class="nav-instruction">{{ upcoming.instruction }}</p>
        <div
          v-if="upcoming.lanes.length > 0"
          class="nav-lanes"
          role="group"
          :aria-label="fr.navigation.lanes.label"
        >
          <span
            v-for="(lane, index) in upcoming.lanes"
            :key="index"
            class="nav-lane"
            :class="{ active: lane.active, valid: lane.valid, invalid: !lane.valid }"
            role="img"
            :aria-label="laneAriaLabel(lane)"
            :title="laneAriaLabel(lane)"
          >
            <component :is="laneIcon(lane)" :size="16" aria-hidden="true" />
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.nav-card {
  display: grid;
  gap: 6px;
  padding: 10px 14px 12px;
  border-radius: 18px;
}

.nav-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
}

.nav-eyebrow {
  margin-right: auto;
}

.nav-local-processing {
  flex-shrink: 0;
  padding: 3px 7px;
  border: 1px solid rgba(14, 165, 233, 0.2);
  border-radius: 999px;
  background: rgba(14, 165, 233, 0.08);
  color: #0369a1;
  font-size: 9px;
  font-weight: 850;
  letter-spacing: 0.35px;
  line-height: 1.2;
  text-transform: uppercase;
}

.nav-card-head .badge {
  gap: 5px;
}

.nav-voice-btn {
  flex-shrink: 0;
}

.nav-waiting {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.nav-card-body {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.nav-maneuver-icon {
  position: relative;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 16px;
  background: var(--primary);
  color: #ffffff;
  box-shadow: 0 6px 16px rgba(13, 148, 136, 0.28);
}

.nav-roundabout-exit {
  position: absolute;
  right: -4px;
  bottom: -5px;
  padding: 1px 5px;
  border-radius: 999px;
  background: #ffffff;
  color: var(--primary-strong);
  border: 1px solid var(--primary);
  font-size: 9.5px;
  font-weight: 800;
  white-space: nowrap;
  line-height: 1.35;
}

.nav-card-text {
  display: grid;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.nav-maneuver-distance {
  font-size: 21px;
  line-height: 1.15;
  font-weight: 800;
  letter-spacing: -0.4px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.nav-instruction {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.35;
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.nav-lanes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.nav-lane {
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 24px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: #64748b;
}

.nav-lane.valid {
  color: #1e293b;
  border-color: var(--border-strong);
  background: var(--surface);
}

.nav-lane.active {
  background: #0284c7;
  border-color: #0369a1;
  color: #ffffff;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.2), 0 3px 8px rgba(3, 105, 161, 0.24);
}

.nav-lane.invalid {
  opacity: 0.45;
}

:global(.eyebrow) {
  font-size: 10.5px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.7px;
  color: var(--primary-strong);
}

:global(.spinner) {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 2px solid rgba(13, 148, 136, 0.25);
  border-top-color: var(--primary);
  animation: nav-spin 0.8s linear infinite;
  flex-shrink: 0;
}

@keyframes nav-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 767px) {
  .nav-card {
    padding: 8px 12px 10px;
    border-radius: 16px;
  }

  .nav-maneuver-icon {
    width: 50px;
    height: 50px;
    border-radius: 14px;
  }

  .nav-maneuver-distance {
    font-size: 19px;
  }

  .nav-instruction {
    font-size: 13px;
  }
}
</style>
