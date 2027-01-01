<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  ChevronDown,
  CircleAlert,
  Disc3,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-vue-next';
import { useMusicPlayer } from '@/composables/useMusicPlayer';
import { fr } from '@/i18n/fr';
import type { MusicImportError, MusicLibrarySort, MusicTrack } from '@/types/music';
import { formatTrackTime } from '@/utils/formatters';
import { filterAndSortTracks } from '@/utils/musicQueue';

const {
  tracks,
  currentTrackId,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeat,
  ducking,
  isFullPlayerOpen,
  importing,
  importErrors,
  importNotice,
  playbackError,
  persistent,
  importFiles,
  removeTrack,
  clearLibrary,
  selectTrack,
  togglePlay,
  next,
  previous,
  seek,
  setVolume,
  toggleMute,
  toggleShuffle,
  cycleRepeat,
  closeFullPlayer,
} = useMusicPlayer();

const fileInput = ref<HTMLInputElement | null>(null);
const dialogEl = ref<HTMLElement | null>(null);
const libraryQuery = ref('');
const sortMode = ref<MusicLibrarySort>('title');
const confirmingClear = ref(false);
const importErrorsExpanded = ref(false);
let previouslyFocused: HTMLElement | null = null;

const importErrorsSummary = computed(() =>
  fr.music.importErrorsSummary.replace('{count}', String(importErrors.value.length)),
);

const libraryTracks = computed(() =>
  filterAndSortTracks(tracks.value, libraryQuery.value, sortMode.value),
);

const currentTitle = computed(
  () => currentTrack.value?.title || currentTrack.value?.fileName || fr.music.untitled,
);
const currentArtist = computed(() => currentTrack.value?.artist || fr.music.unknownArtist);
const currentAlbum = computed(() => currentTrack.value?.album || fr.music.unknownAlbum);
const elapsedLabel = computed(() => formatTrackTime(currentTime.value));
const remainingLabel = computed(() =>
  formatTrackTime(Math.max(0, (duration.value || 0) - (currentTime.value || 0))),
);
const seekMax = computed(() => (duration.value > 0 ? duration.value : 1));
const seekValue = computed(() =>
  duration.value > 0 ? Math.min(currentTime.value, duration.value) : 0,
);
const seekValueText = computed(
  () => `${formatTrackTime(currentTime.value)} / ${formatTrackTime(duration.value)}`,
);
const repeatLabel = computed(
  () => `${fr.music.repeat} : ${fr.music.repeatMode[repeat.value]}`,
);
const volumeIcon = computed(() => (muted.value || volume.value === 0 ? VolumeX : Volume2));
const muteLabel = computed(() => (muted.value ? fr.music.unmute : fr.music.mute));

function importErrorMessage(error: MusicImportError): string {
  const template = fr.music.errors[error.code] ?? fr.music.errors.corrupt;
  return template.replace('{file}', error.fileName);
}

function trackTitle(track: MusicTrack): string {
  return track.title || track.fileName || fr.music.untitled;
}

function trackArtist(track: MusicTrack): string {
  return track.artist || fr.music.unknownArtist;
}

function deleteLabel(track: MusicTrack): string {
  return fr.music.deleteTrack.replace('{title}', trackTitle(track));
}

function openFilePicker(): void {
  fileInput.value?.click();
}

async function handleFilesSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const files = input?.files ? Array.from(input.files) : [];
  if (input) input.value = '';
  await importFiles(files);
}

function handleSeekInput(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  const value = target ? Number(target.value) : 0;
  seek(value);
}

function handleVolumeInput(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  const value = target ? Number(target.value) : 0;
  setVolume(value);
}

function handleTogglePlay(): void {
  void togglePlay();
}

function handlePrevious(): void {
  void previous();
}

function handleNext(): void {
  void next();
}

function handleSelectTrack(id: string): void {
  void selectTrack(id);
}

function handleRemoveTrack(id: string): void {
  void removeTrack(id);
}

async function handleConfirmClear(): Promise<void> {
  confirmingClear.value = false;
  libraryQuery.value = '';
  await clearLibrary();
}

function handleSortChange(event: Event): void {
  const value = (event.target as HTMLSelectElement | null)?.value;
  if (value === 'title' || value === 'artist' || value === 'duration') {
    sortMode.value = value;
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isFullPlayerOpen.value) {
    event.preventDefault();
    closeFullPlayer();
  }
}

function handleImportErrorsToggle(event: Event): void {
  const details = event.target as HTMLDetailsElement | null;
  importErrorsExpanded.value = details?.open ?? false;
}

watch(importErrors, () => {
  importErrorsExpanded.value = false;
});

watch(isFullPlayerOpen, async open => {
  importErrorsExpanded.value = false;
  if (open) {
    confirmingClear.value = false;
    if (typeof document !== 'undefined') {
      previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    await nextTick();
    dialogEl.value?.focus();
  } else {
    confirmingClear.value = false;
    const target = previouslyFocused;
    previouslyFocused = null;
    if (target?.isConnected) target.focus();
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  if (isFullPlayerOpen.value) {
    void nextTick(() => dialogEl.value?.focus());
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isFullPlayerOpen"
      class="music-player-backdrop"
      @click.self="closeFullPlayer"
    >
      <section
        ref="dialogEl"
        class="music-player-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="music-player-title"
        tabindex="-1"
      >
        <div class="sheet-handle" aria-hidden="true" />

        <header class="music-header">
          <div class="music-header-titles">
            <span class="eyebrow">{{ fr.music.eyebrow }}</span>
            <h2 id="music-player-title">{{ fr.music.title }}</h2>
          </div>
          <button
            type="button"
            class="icon-button sm music-close-btn"
            :aria-label="fr.music.closePlayer"
            :title="fr.music.closePlayer"
            @click="closeFullPlayer"
          >
            <X :size="17" aria-hidden="true" />
          </button>
        </header>

        <div class="music-scroll">
          <section class="music-now-playing" aria-labelledby="music-now-playing-title">
            <h3 id="music-now-playing-title" class="sr-only">{{ fr.music.nowPlaying }}</h3>

            <template v-if="currentTrack">
              <div class="music-now-head">
                <div class="music-artwork" aria-hidden="true">
                  <img
                    v-if="currentTrack.artworkDataUrl"
                    :src="currentTrack.artworkDataUrl"
                    alt=""
                    class="music-artwork-img"
                  />
                  <Disc3 v-else :size="30" />
                </div>
                <div class="music-now-meta">
                  <p class="music-now-title">{{ currentTitle }}</p>
                  <p class="music-now-artist">{{ currentArtist }}</p>
                  <p class="music-now-album">{{ currentAlbum }}</p>
                  <span v-if="currentTrack.missing" class="badge danger music-missing">
                    {{ fr.music.missingFile }}
                  </span>
                </div>
              </div>

              <div class="music-progress">
                <span class="music-time">
                  <span class="sr-only">{{ fr.music.elapsed }} </span>{{ elapsedLabel }}
                </span>
                <input
                  class="music-seek"
                  type="range"
                  min="0"
                  :max="seekMax"
                  step="0.1"
                  :value="seekValue"
                  :aria-label="fr.music.seekAriaLabel"
                  :aria-valuetext="seekValueText"
                  @input="handleSeekInput"
                />
                <span class="music-time">
                  <span class="sr-only">{{ fr.music.remaining }} </span>{{ remainingLabel }}
                </span>
              </div>

              <p v-if="ducking" class="music-ducking" role="status">
                <Volume2 :size="14" aria-hidden="true" />
                <span>{{ fr.music.ducking }}</span>
              </p>

              <p v-if="playbackError" class="fr-alert music-error" role="alert">
                <AlertTriangle :size="16" aria-hidden="true" />
                <span>{{ playbackError }}</span>
              </p>

              <div class="music-controls" role="group" :aria-label="fr.music.playerAriaLabel">
                <button
                  type="button"
                  class="music-ctrl-btn"
                  :class="{ 'music-ctrl-btn--active': shuffle }"
                  :aria-label="shuffle ? fr.music.shuffleOn : fr.music.shuffleOff"
                  :aria-pressed="shuffle"
                  :title="fr.music.shuffle"
                  @click="toggleShuffle"
                >
                  <Shuffle :size="18" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  class="music-ctrl-btn"
                  :aria-label="fr.music.previous"
                  :title="fr.music.previous"
                  @click="handlePrevious"
                >
                  <SkipBack :size="22" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  class="music-ctrl-btn music-ctrl-btn--play"
                  :aria-label="isPlaying ? fr.music.pause : fr.music.play"
                  :title="isPlaying ? fr.music.pause : fr.music.play"
                  @click="handleTogglePlay"
                >
                  <Pause v-if="isPlaying" :size="22" aria-hidden="true" />
                  <Play v-else :size="22" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  class="music-ctrl-btn"
                  :aria-label="fr.music.next"
                  :title="fr.music.next"
                  @click="handleNext"
                >
                  <SkipForward :size="22" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  class="music-ctrl-btn"
                  :class="{ 'music-ctrl-btn--active': repeat !== 'off' }"
                  :aria-label="repeatLabel"
                  :aria-pressed="repeat !== 'off'"
                  :title="repeatLabel"
                  @click="cycleRepeat"
                >
                  <Repeat1 v-if="repeat === 'one'" :size="18" aria-hidden="true" />
                  <Repeat v-else :size="18" aria-hidden="true" />
                </button>
              </div>
              <span class="sr-only" role="status" aria-live="polite">{{ repeatLabel }}</span>

              <div class="music-volume">
                <button
                  type="button"
                  class="music-ctrl-btn music-ctrl-btn--small"
                  :aria-label="muteLabel"
                  :aria-pressed="muted"
                  :title="muteLabel"
                  @click="toggleMute"
                >
                  <component :is="volumeIcon" :size="18" aria-hidden="true" />
                </button>
                <input
                  class="music-volume-range"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  :value="volume"
                  :aria-label="fr.music.volumeAriaLabel"
                  @input="handleVolumeInput"
                />
              </div>
            </template>

            <div v-else class="music-no-track">
              <ListMusic :size="22" aria-hidden="true" />
              <span>{{ fr.music.emptyTitle }}</span>
            </div>
          </section>

          <section class="music-library" aria-labelledby="music-library-title">
            <header class="music-library-header">
              <div>
                <h3 id="music-library-title">{{ fr.music.libraryTitle }}</h3>
                <p class="music-library-count">
                  {{ fr.music.libraryCount.replace('{count}', String(tracks.length)) }}
                </p>
              </div>
              <div class="music-library-actions">
                <input
                  ref="fileInput"
                  class="sr-only"
                  type="file"
                  accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac"
                  multiple
                  :aria-label="fr.music.importLabel"
                  data-testid="music-file-input"
                  @change="handleFilesSelected"
                />
                <button
                  type="button"
                  class="btn btn-primary btn-sm music-import-btn"
                  :disabled="importing"
                  @click="openFilePicker"
                >
                  <span v-if="importing" class="spinner" aria-hidden="true" />
                  <Upload v-else :size="15" aria-hidden="true" />
                  <span>{{ importing ? fr.music.importing : fr.music.importLabel }}</span>
                </button>
                <button
                  v-if="tracks.length > 0"
                  type="button"
                  class="btn btn-secondary btn-sm music-clear-btn"
                  :aria-expanded="confirmingClear"
                  @click="confirmingClear = !confirmingClear"
                >
                  <Trash2 :size="15" aria-hidden="true" />
                  <span>{{ fr.music.clearLibrary }}</span>
                </button>
              </div>
            </header>

            <p class="music-hint">{{ fr.music.importHint }}</p>
            <p class="music-local-notice">{{ fr.music.localOnlyNotice }}</p>
            <p v-if="!persistent" class="fr-notice-warn music-storage-warning" role="status">
              {{ fr.music.storageUnavailable }}
            </p>
            <p v-if="importNotice" class="music-import-notice" role="status">
              {{ importNotice }}
            </p>
            <details
              v-if="importErrors.length > 0"
              class="music-import-errors"
              :open="importErrorsExpanded"
              @toggle="handleImportErrorsToggle"
            >
              <summary class="music-import-errors-summary">
                <CircleAlert :size="15" aria-hidden="true" />
                <span class="music-import-errors-summary-label">{{ importErrorsSummary }}</span>
                <ChevronDown
                  :size="16"
                  aria-hidden="true"
                  class="music-import-errors-chevron"
                />
              </summary>
              <ul class="music-import-errors-list">
                <li
                  v-for="(error, index) in importErrors"
                  :key="`${error.code}-${error.fileName}-${index}`"
                >
                  <CircleAlert :size="14" aria-hidden="true" />
                  <span>{{ importErrorMessage(error) }}</span>
                </li>
              </ul>
            </details>

            <div
              v-if="confirmingClear"
              class="music-clear-confirm"
              role="alertdialog"
              aria-labelledby="music-clear-title"
              aria-describedby="music-clear-desc"
            >
              <p id="music-clear-title" class="music-clear-title">
                {{ fr.music.clearConfirmTitle }}
              </p>
              <p id="music-clear-desc" class="music-clear-desc">
                {{ fr.music.clearConfirmDescription }}
              </p>
              <div class="music-clear-actions">
                <button
                  type="button"
                  class="btn btn-secondary btn-sm music-clear-cancel"
                  @click="confirmingClear = false"
                >
                  {{ fr.music.cancel }}
                </button>
                <button
                  type="button"
                  class="btn btn-sm music-danger-btn music-clear-confirm-btn"
                  @click="handleConfirmClear"
                >
                  <Trash2 :size="14" aria-hidden="true" />
                  <span>{{ fr.music.confirmClear }}</span>
                </button>
              </div>
            </div>

            <template v-if="tracks.length > 0">
              <div class="music-library-tools">
                <label class="music-search-field">
                  <Search :size="15" aria-hidden="true" />
                  <input
                    v-model="libraryQuery"
                    type="search"
                    :placeholder="fr.music.searchPlaceholder"
                    :aria-label="fr.music.searchAriaLabel"
                    class="music-search-input"
                  />
                </label>
                <select
                  class="music-sort"
                  :value="sortMode"
                  :aria-label="fr.music.sortAriaLabel"
                  @change="handleSortChange"
                >
                  <option value="title">{{ fr.music.sort.title }}</option>
                  <option value="artist">{{ fr.music.sort.artist }}</option>
                  <option value="duration">{{ fr.music.sort.duration }}</option>
                </select>
              </div>

              <p v-if="libraryTracks.length === 0" class="music-empty-search">
                {{ fr.music.libraryEmptySearch }}
              </p>
              <ul v-else class="music-track-list">
                <li
                  v-for="track in libraryTracks"
                  :key="track.id"
                  class="music-track-item"
                  :class="{
                    'music-track-item--current': track.id === currentTrackId,
                    'music-track-item--missing': track.missing,
                  }"
                >
                  <button
                    type="button"
                    class="music-track-select"
                    :aria-current="track.id === currentTrackId ? 'true' : undefined"
                    @click="handleSelectTrack(track.id)"
                  >
                    <span class="music-track-main">
                      <span class="music-track-title">{{ trackTitle(track) }}</span>
                      <span class="music-track-sub">
                        {{ trackArtist(track) }}
                        <template v-if="track.album"> · {{ track.album }}</template>
                      </span>
                      <span v-if="track.missing" class="badge danger music-track-missing">
                        {{ fr.music.missingFile }}
                      </span>
                    </span>
                    <span class="music-track-duration">
                      {{ formatTrackTime(track.durationSeconds) }}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="icon-button sm music-track-delete"
                    :aria-label="deleteLabel(track)"
                    :title="fr.music.deleteTrackShort"
                    @click="handleRemoveTrack(track.id)"
                  >
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </li>
              </ul>
            </template>

            <div v-else class="music-empty">
              <span class="music-empty-icon" aria-hidden="true">
                <ListMusic :size="22" />
              </span>
              <p class="music-empty-title">{{ fr.music.emptyTitle }}</p>
              <p class="music-empty-desc">{{ fr.music.emptyDescription }}</p>
            </div>
          </section>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.music-player-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  width: 100%;
  max-width: 100vw;
  overflow-x: hidden;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0;
  background: rgba(15, 23, 42, 0.48);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}

.music-player-sheet {
  width: min(640px, 100%);
  max-width: 100%;
  min-width: 0;
  max-height: min(88vh, 760px);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  color: var(--text);
  border-radius: 22px 22px 0 0;
  box-shadow: var(--shadow-lg);
  outline: none;
  overflow: hidden;
}

.sheet-handle {
  width: 38px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 10px auto 2px;
  flex-shrink: 0;
}

.music-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  padding: 10px 18px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.music-header-titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}

.music-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.2px;
  color: var(--ink);
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-close-btn {
  flex-shrink: 0;
}

.music-scroll {
  min-width: 0;
  max-width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 16px 18px calc(20px + env(safe-area-inset-bottom));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}

.music-now-playing,
.music-library {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-width: 0;
  max-width: 100%;
}

.music-now-head {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  max-width: 100%;
}

.music-artwork {
  width: 74px;
  height: 74px;
  flex-shrink: 0;
  border-radius: 16px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--primary-soft);
  color: var(--primary-strong);
  box-shadow: var(--shadow-sm);
}

.music-artwork-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.music-now-meta {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  display: grid;
  gap: 2px;
}

.music-now-title {
  margin: 0;
  font-size: 16.5px;
  font-weight: 750;
  color: var(--ink);
  line-height: 1.25;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.music-now-artist {
  margin: 0;
  font-size: 13.5px;
  color: var(--text);
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.music-now-album {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.music-missing {
  justify-self: start;
  margin-top: 2px;
}

.music-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.music-time {
  font-size: 11.5px;
  font-weight: 650;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  min-width: 34px;
  flex-shrink: 0;
  text-align: center;
}

.music-seek,
.music-volume-range {
  accent-color: var(--primary);
  cursor: pointer;
}

.music-seek {
  flex: 1;
  min-width: 0;
  height: 28px;
}

.music-ducking {
  margin: 0;
  display: inline-flex;
  align-items: flex-start;
  gap: 7px;
  justify-self: start;
  max-width: 100%;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: #92400e;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-ducking svg {
  flex-shrink: 0;
  margin-top: 1px;
}

.music-ducking span {
  min-width: 0;
}

.music-error {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  align-items: flex-start;
  overflow-wrap: anywhere;
}

.music-error span {
  min-width: 0;
}

.music-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  row-gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.music-ctrl-btn {
  display: inline-grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--primary-strong);
  transition: background 0.15s ease, color 0.15s ease;
}

.music-ctrl-btn:hover {
  background: var(--primary-soft);
}

.music-ctrl-btn--active {
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.music-ctrl-btn--play {
  width: 56px;
  height: 56px;
  border-radius: 999px;
  background: var(--primary);
  color: #fff;
  box-shadow: 0 6px 16px rgba(13, 148, 136, 0.28);
}

.music-ctrl-btn--play:hover {
  background: var(--primary-strong);
}

.music-ctrl-btn--small {
  width: 38px;
  height: 38px;
}

.music-volume {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.music-volume-range {
  flex: 1;
  min-width: 0;
  height: 28px;
}

.music-no-track {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  padding: 14px;
  border-radius: 14px;
  background: var(--surface-2);
  color: var(--muted);
  font-size: 13px;
  font-weight: 600;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-no-track span {
  min-width: 0;
}

.music-library {
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.music-library-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
}

.music-library-header > div:first-child {
  min-width: 0;
  max-width: 100%;
}

.music-library-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 750;
  color: var(--ink);
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-library-count {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-library-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
}

.music-library-actions .btn {
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  text-align: center;
  line-height: 1.25;
}

.music-hint,
.music-local-notice {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted);
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-local-notice {
  color: var(--primary-strong);
  font-weight: 600;
}

.music-storage-warning {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  align-items: flex-start;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-import-notice {
  margin: 0;
  min-width: 0;
  max-width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-import-errors {
  min-width: 0;
  max-width: 100%;
  margin: 0;
  border: 1px solid #fecdd3;
  border-radius: 12px;
  background: var(--danger-soft);
  color: #9f1239;
  overflow: hidden;
}

.music-import-errors-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 9px 12px;
  list-style: none;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
  user-select: none;
}

.music-import-errors-summary::-webkit-details-marker {
  display: none;
}

.music-import-errors-summary::marker {
  content: '';
}

.music-import-errors-summary:hover {
  background: rgba(255, 255, 255, 0.45);
}

.music-import-errors-summary svg {
  flex-shrink: 0;
}

.music-import-errors-summary-label {
  flex: 1 1 auto;
  min-width: 0;
}

.music-import-errors-chevron {
  margin-left: auto;
  transition: transform 0.15s ease;
}

.music-import-errors[open] .music-import-errors-chevron {
  transform: rotate(180deg);
}

.music-import-errors-list {
  list-style: none;
  margin: 0;
  padding: 0 12px 10px;
  display: grid;
  gap: 5px;
  min-width: 0;
}

.music-import-errors-list li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.55);
  color: #9f1239;
  font-size: 12.5px;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-import-errors-list li span {
  min-width: 0;
}

.music-import-errors-list svg {
  flex-shrink: 0;
  margin-top: 2px;
}

.music-clear-confirm {
  display: grid;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 12px;
  border-radius: 12px;
  background: var(--danger-soft);
  border: 1px solid #fecdd3;
}

.music-clear-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 750;
  color: #9f1239;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-clear-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: #9f1239;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-clear-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  flex-wrap: wrap;
  margin-top: 4px;
}

.music-clear-actions .btn {
  white-space: normal;
  min-width: 0;
  max-width: 100%;
  text-align: center;
}

.music-danger-btn {
  background: var(--danger);
  color: #fff;
}

.music-danger-btn:hover:not(:disabled) {
  background: #9f1239;
}

.music-library-tools {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
}

.music-search-field {
  flex: 1 1 180px;
  min-width: 0;
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  min-height: 40px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
  color: var(--muted);
}

.music-search-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  font-size: 13px;
  color: var(--ink);
  outline: none;
}

.music-sort {
  min-height: 40px;
  min-width: 0;
  max-width: 100%;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  font-size: 12.5px;
  font-weight: 600;
}

.music-empty-search {
  margin: 0;
  padding: 14px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
  background: var(--surface-2);
  border-radius: 12px;
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-track-list {
  list-style: none;
  margin: 0;
  padding: 0;
  min-width: 0;
  max-width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}

.music-track-item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.music-track-item:hover {
  background: var(--surface-2);
}

.music-track-item--current {
  background: var(--primary-soft);
  border-color: rgba(13, 148, 136, 0.25);
}

.music-track-item--missing .music-track-title {
  color: var(--muted);
}

.music-track-select {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  min-height: 48px;
  border-radius: 12px;
}

.music-track-main {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.music-track-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.3;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.music-track-sub {
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1.3;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.music-track-missing {
  justify-self: start;
  margin-top: 2px;
}

.music-track-duration {
  flex-shrink: 0;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.music-track-delete {
  flex-shrink: 0;
  margin-right: 4px;
  color: var(--muted);
}

.music-track-delete:hover {
  color: var(--danger);
  border-color: #fecdd3;
  background: var(--danger-soft);
}

.music-empty {
  display: grid;
  justify-items: center;
  text-align: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 20px 14px;
  border-radius: 14px;
  background: var(--surface-2);
  border: 1px dashed var(--border-strong);
}

.music-empty-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.music-empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 750;
  color: var(--ink);
  white-space: normal;
  overflow-wrap: anywhere;
}

.music-empty-desc {
  margin: 0;
  max-width: 420px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--muted);
  white-space: normal;
  overflow-wrap: anywhere;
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
  .music-player-backdrop {
    align-items: center;
    padding: 24px;
  }

  .music-player-sheet {
    border-radius: 22px;
  }
}

@media (max-width: 480px) {
  .music-scroll {
    padding: 12px 14px calc(18px + env(safe-area-inset-bottom));
    gap: 14px;
  }

  .music-header {
    padding: 8px 14px 10px;
  }

  .music-artwork {
    width: 62px;
    height: 62px;
    border-radius: 14px;
  }

  .music-now-head {
    gap: 12px;
  }

  .music-library-actions {
    width: 100%;
  }

  .music-library-actions .btn {
    flex: 1 1 100%;
  }

  .music-library-tools {
    flex-direction: column;
    align-items: stretch;
  }

  .music-search-field,
  .music-sort {
    width: 100%;
    flex: 1 1 auto;
  }

  .music-controls {
    gap: 6px;
  }

  .music-ctrl-btn {
    width: 44px;
    height: 44px;
  }

  .music-ctrl-btn--play {
    width: 54px;
    height: 54px;
  }

  .music-now-title {
    font-size: 15px;
  }
}
</style>
