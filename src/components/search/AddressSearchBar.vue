<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { AlertCircle, MapPin, RotateCcw, Search, X } from 'lucide-vue-next';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, SearchStatus } from '@/types/geo';
import { formatPlaceType } from '@/utils/formatters';

const props = defineProps<{
  query: string;
  status: SearchStatus;
  results: readonly GeocodingPlace[];
  errorMessage: string;
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:query', value: string): void;
  (e: 'select', place: GeocodingPlace): void;
  (e: 'clear'): void;
  (e: 'retry'): void;
  (e: 'close'): void;
}>();

const root = ref<HTMLElement | null>(null);
const inputEl = ref<HTMLInputElement | null>(null);

function onInput(event: Event) {
  emit('update:query', (event.target as HTMLInputElement).value);
}

function onPointerDown(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) {
    emit('close');
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    emit('close');
    inputEl.value?.blur();
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown, true);
});
</script>

<template>
  <div ref="root" class="search-root">
    <div class="hud-card search-capsule">
      <Search :size="18" class="search-icon" aria-hidden="true" />
      <input
        ref="inputEl"
        type="search"
        :value="props.query"
        :placeholder="fr.search.placeholder"
        :aria-label="fr.search.ariaLabel"
        autocomplete="off"
        enterkeyhint="search"
        @input="onInput"
        @keydown="onKeydown"
      />
      <span v-if="props.status === 'loading'" class="spinner" aria-hidden="true" />
      <button
        v-else-if="props.query"
        type="button"
        class="clear-btn"
        :aria-label="fr.search.clearAriaLabel"
        @click="emit('clear')"
      >
        <X :size="16" />
      </button>
    </div>

    <Transition name="hud">
      <div
        v-if="props.isOpen && props.status !== 'idle'"
        class="hud-card search-dropdown"
        role="region"
        :aria-label="fr.search.suggestionsAriaLabel"
        aria-live="polite"
      >
        <div v-if="props.status === 'loading'" class="dropdown-state">
          <span class="spinner" />
          <span>{{ fr.search.loading }}</span>
        </div>

        <ul v-else-if="props.status === 'results'" class="suggestion-list" role="listbox">
          <li v-for="place in props.results" :key="place.id" role="option">
            <button type="button" class="suggestion-item" @click="emit('select', place)">
              <span class="suggestion-pin" aria-hidden="true">
                <MapPin :size="16" />
              </span>
              <span class="suggestion-text">
                <strong>{{ place.label }}</strong>
                <small v-if="place.subtitle">{{ place.subtitle }}</small>
              </span>
              <span v-if="formatPlaceType(place.type)" class="badge neutral suggestion-type">
                {{ formatPlaceType(place.type) }}
              </span>
            </button>
          </li>
        </ul>

        <div v-else-if="props.status === 'empty'" class="dropdown-state muted">
          <MapPin :size="16" aria-hidden="true" />
          <span>{{ fr.search.empty }}</span>
        </div>

        <div v-else-if="props.status === 'error'" class="dropdown-error" role="alert">
          <div class="dropdown-error-text">
            <AlertCircle :size="16" aria-hidden="true" />
            <span>{{ props.errorMessage }}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" @click="emit('retry')">
            <RotateCcw :size="14" />
            <span>{{ fr.search.retry }}</span>
          </button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.search-root {
  position: relative;
  width: 100%;
  min-width: 0;
}

.search-capsule {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  min-height: 46px;
  border-radius: 14px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.search-capsule:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.2), var(--shadow-md);
}

.search-icon {
  color: var(--primary-strong);
  flex-shrink: 0;
}

.search-capsule input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 6px 0;
  color: var(--ink);
  font-size: 14.5px;
  outline: none;
}

.search-capsule input::placeholder {
  color: #94a3b8;
}

.search-capsule input::-webkit-search-cancel-button {
  display: none;
}

.clear-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: #f1f5f9;
  color: #475569;
  flex-shrink: 0;
}

.clear-btn:hover {
  background: #e2e8f0;
  color: var(--ink);
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  z-index: 40;
  max-height: min(360px, 50dvh);
  overflow-y: auto;
  padding: 6px;
}

.suggestion-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 2px;
}

.suggestion-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  padding: 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
  transition: background 0.12s ease;
}

.suggestion-item:hover,
.suggestion-item:focus-visible {
  background: var(--primary-soft);
}

.suggestion-pin {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--surface-2);
  color: var(--primary-strong);
  flex-shrink: 0;
}

.suggestion-text {
  display: grid;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.suggestion-text strong {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.suggestion-text small {
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.suggestion-type {
  flex-shrink: 0;
}

.dropdown-state {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 12px;
  font-size: 13.5px;
  color: var(--text);
}

.dropdown-state.muted {
  color: var(--muted);
}

.dropdown-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  flex-wrap: wrap;
}

.dropdown-error-text {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--danger);
}

@media (max-width: 480px) {
  .suggestion-type {
    display: none;
  }
}
</style>
