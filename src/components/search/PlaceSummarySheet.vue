<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy, MapPin, Navigation, Trash2, X } from 'lucide-vue-next';
import { DATA_SOURCES } from '@/config/dataSources';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace } from '@/types/geo';
import { formatCoordinates, formatPlaceType } from '@/utils/formatters';

const props = defineProps<{
  place: GeocodingPlace;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'route'): void;
}>();

const copied = ref(false);

async function copyCoordinates() {
  if (!navigator.clipboard) {
    copied.value = false;
    return;
  }
  const value = formatCoordinates({ lat: props.place.lat, lon: props.place.lon });
  try {
    await navigator.clipboard.writeText(value);
    copied.value = true;
    window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <section
    class="hud-card place-sheet"
    role="region"
    aria-labelledby="place-sheet-title"
  >
    <div class="sheet-handle" aria-hidden="true" />

    <header class="sheet-header">
      <div class="sheet-meta">
        <span class="eyebrow">{{ fr.placeSheet.eyebrow }}</span>
        <span v-if="formatPlaceType(props.place.type)" class="badge">
          {{ formatPlaceType(props.place.type) }}
        </span>
      </div>
      <button
        type="button"
        class="icon-button sm"
        :aria-label="fr.placeSheet.closeAriaLabel"
        @click="emit('close')"
      >
        <X :size="16" />
      </button>
    </header>

    <div class="sheet-body">
      <div class="sheet-icon" aria-hidden="true">
        <MapPin :size="18" />
      </div>
      <div class="sheet-info">
        <h2 id="place-sheet-title">{{ props.place.label }}</h2>
        <p v-if="props.place.subtitle" class="sheet-subtitle">{{ props.place.subtitle }}</p>
        <div class="sheet-coords">
          <span>{{ fr.placeSheet.coordinatesLabel }} :</span>
          <code>{{ formatCoordinates({ lat: props.place.lat, lon: props.place.lon }) }}</code>
          <button type="button" class="copy-btn" @click="copyCoordinates">
            <Check v-if="copied" :size="13" />
            <Copy v-else :size="13" />
            <span>{{ copied ? fr.placeSheet.coordsCopied : fr.placeSheet.copyCoords }}</span>
          </button>
        </div>
      </div>
    </div>

    <footer class="sheet-actions">
      <button type="button" class="btn btn-primary btn-sm" @click="emit('route')">
        <Navigation :size="15" />
        <span>{{ fr.placeSheet.calculateRoute }}</span>
      </button>
      <button type="button" class="btn btn-secondary btn-sm" @click="emit('close')">
        <Trash2 :size="15" />
        <span>{{ fr.placeSheet.clearDestination }}</span>
      </button>
    </footer>
    <p class="sheet-data-note">
      {{ fr.placeSheet.dataNoticePrefix
      }}<a
        :href="DATA_SOURCES.openStreetMapCopyright.url"
        target="_blank"
        rel="noopener noreferrer"
      >{{ fr.dataSources.openStreetMapContributors }}</a
      >{{ fr.placeSheet.dataNoticeVia
      }}<a :href="DATA_SOURCES.photon.url" target="_blank" rel="noopener noreferrer">{{
        fr.dataSources.photon
      }}</a
      >{{ fr.placeSheet.dataNoticeOr
      }}<a :href="DATA_SOURCES.nominatim.url" target="_blank" rel="noopener noreferrer">{{
        fr.dataSources.nominatim
      }}</a
      >{{ fr.placeSheet.dataNoticeEnd }}
    </p>
  </section>
</template>

<style scoped>
.place-sheet {
  padding: 12px 16px 14px;
  display: grid;
  gap: 10px;
}

.sheet-handle {
  display: none;
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 0 auto 2px;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sheet-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sheet-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.sheet-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: var(--primary-soft);
  color: var(--primary-strong);
  flex-shrink: 0;
}

.sheet-info {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.sheet-info h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.3;
  font-weight: 700;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.sheet-subtitle {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}

.sheet-coords {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--muted);
}

.sheet-coords code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: #f1f5f9;
  color: #334155;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 11.5px;
}

.copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--primary-strong);
  font-size: 12px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 6px;
}

.copy-btn:hover {
  background: var(--primary-soft);
}

.sheet-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sheet-data-note {
  margin: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.sheet-data-note a {
  color: inherit;
  text-decoration: underline;
}

@media (max-width: 767px) {
  .place-sheet {
    border-radius: 20px 20px 14px 14px;
    padding: 8px 14px 14px;
  }

  .sheet-handle {
    display: block;
  }

  .sheet-actions {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
