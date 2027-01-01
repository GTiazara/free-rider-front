<script setup lang="ts">
import { computed } from 'vue';
import { Disc3, Pause, Play, SkipForward, Volume2 } from 'lucide-vue-next';
import { useMusicPlayer } from '@/composables/useMusicPlayer';
import { fr } from '@/i18n/fr';

const emit = defineEmits<{
  (e: 'open'): void;
}>();

const {
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  ducking,
  togglePlay,
  next,
} = useMusicPlayer();

const trackTitle = computed(
  () => currentTrack.value?.title || currentTrack.value?.fileName || fr.music.untitled,
);
const trackArtist = computed(() => currentTrack.value?.artist || fr.music.unknownArtist);
const progressPercent = computed(() => {
  if (duration.value <= 0) return 0;
  return Math.max(0, Math.min(100, (currentTime.value / duration.value) * 100));
});
const progressText = computed(
  () => `${Math.round(progressPercent.value)} % — ${trackTitle.value}`,
);

function openFullPlayer(): void {
  emit('open');
}

function handleTogglePlay(): void {
  void togglePlay();
}

function handleNext(): void {
  void next();
}
</script>

<template>
  <aside
    v-if="currentTrack"
    class="mini-player"
    :class="{ 'mini-player--ducking': ducking }"
    :data-ducking="ducking ? 'true' : 'false'"
    role="region"
    :aria-label="fr.music.miniPlayerAriaLabel"
  >
    <div
      class="mini-player-progress"
      role="progressbar"
      :aria-label="fr.music.progressAriaLabel"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="Math.round(progressPercent)"
      :aria-valuetext="progressText"
    >
      <span class="mini-player-progress-fill" :style="{ width: `${progressPercent}%` }" />
    </div>

    <button
      type="button"
      class="mini-player-open"
      :aria-label="`${fr.music.openFullPlayer} : ${trackTitle}`"
      :title="fr.music.openFullPlayer"
      @click="openFullPlayer"
    >
      <span class="mini-player-artwork" aria-hidden="true">
        <img
          v-if="currentTrack.artworkDataUrl"
          :src="currentTrack.artworkDataUrl"
          alt=""
          class="mini-player-artwork-img"
        />
        <Disc3 v-else :size="18" />
      </span>
      <span class="mini-player-meta">
        <span class="mini-player-title">{{ trackTitle }}</span>
        <span class="mini-player-artist">{{ trackArtist }}</span>
      </span>
      <span v-if="ducking" class="mini-player-ducking" :title="fr.music.ducking">
        <Volume2 :size="14" aria-hidden="true" />
        <span class="sr-only">{{ fr.music.ducking }}</span>
      </span>
    </button>

    <span class="mini-player-divider" aria-hidden="true" />

    <div class="mini-player-controls">
      <button
        type="button"
        class="mini-player-btn mini-player-btn--primary"
        :aria-label="isPlaying ? fr.music.pause : fr.music.play"
        :title="isPlaying ? fr.music.pause : fr.music.play"
        @click="handleTogglePlay"
      >
        <Pause v-if="isPlaying" :size="18" aria-hidden="true" />
        <Play v-else :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="mini-player-btn"
        :aria-label="fr.music.next"
        :title="fr.music.next"
        @click="handleNext"
      >
        <SkipForward :size="18" aria-hidden="true" />
      </button>
    </div>

  </aside>
</template>

<style scoped>
.mini-player {
  position: relative;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  flex-shrink: 0;
  min-height: 56px;
  padding: 6px 10px;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-top: 1px solid var(--border);
  box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.08);
}

.mini-player--ducking {
  background: rgba(230, 246, 244, 0.97);
}

.mini-player-progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: #e2e8f0;
  overflow: hidden;
}

.mini-player-progress-fill {
  display: block;
  height: 100%;
  background: var(--primary);
  transition: width 0.2s linear;
}

.mini-player-open {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 2px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  text-align: left;
  min-height: 44px;
}

.mini-player-open:hover {
  background: var(--surface-2);
}

.mini-player-artwork {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.mini-player-artwork-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.mini-player-meta {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.mini-player-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.25;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.mini-player-artist {
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1.25;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.mini-player-ducking {
  flex-shrink: 0;
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: #92400e;
}

.mini-player-divider {
  width: 1px;
  height: 28px;
  background: var(--border);
  flex-shrink: 0;
}

.mini-player-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.mini-player-btn {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--primary-strong);
  transition: background 0.15s ease, color 0.15s ease;
}

.mini-player-btn:hover {
  background: var(--primary-soft);
}

.mini-player-btn--primary {
  background: var(--primary);
  color: #fff;
}

.mini-player-btn--primary:hover {
  background: var(--primary-strong);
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

@media (min-width: 768px) {
  .mini-player {
    padding-inline: max(16px, calc((100% - 720px) / 2));
  }
}

@media (max-width: 360px) {
  .mini-player {
    gap: 4px;
    padding: 6px 8px;
  }

  .mini-player-open {
    gap: 8px;
  }

  .mini-player-artwork {
    width: 34px;
    height: 34px;
  }

  .mini-player-btn {
    width: 38px;
    height: 38px;
  }
}
</style>
