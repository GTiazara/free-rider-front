<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import maplibregl from 'maplibre-gl';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, MapCoords, MapStatus, MapViewportState } from '@/types/geo';

const props = defineProps<{
  styleUrl: string;
  initialViewport: MapViewportState;
  userLocation: MapCoords | null;
  selectedPlace: GeocodingPlace | null;
}>();

const emit = defineEmits<{
  (e: 'statusChange', status: MapStatus): void;
  (e: 'viewportChange', viewport: MapViewportState): void;
  (e: 'bearingChange', bearing: number): void;
}>();

const container = ref<HTMLDivElement | null>(null);
let map: maplibregl.Map | null = null;
let userMarker: maplibregl.Marker | null = null;
let destinationMarker: maplibregl.Marker | null = null;
let resizeObserver: ResizeObserver | null = null;
let hasLoadedOnce = false;
let tileErrorCount = 0;

function updateUserMarker(coords: MapCoords | null) {
  if (!map) return;
  if (!coords) {
    userMarker?.remove();
    userMarker = null;
    return;
  }
  if (!userMarker) {
    const el = document.createElement('div');
    el.className = 'fr-user-marker';
    el.setAttribute('aria-label', fr.status.gpsActive);
    userMarker = new maplibregl.Marker({ element: el })
      .setLngLat([coords.lon, coords.lat])
      .addTo(map);
  } else {
    userMarker.setLngLat([coords.lon, coords.lat]);
  }
}

function updateDestinationMarker(place: GeocodingPlace | null) {
  if (!map) return;
  if (!place) {
    destinationMarker?.remove();
    destinationMarker = null;
    return;
  }
  if (!destinationMarker) {
    const el = document.createElement('div');
    el.className = 'fr-destination-marker';
    el.setAttribute('aria-label', place.label);
    destinationMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([place.lon, place.lat])
      .addTo(map);
  } else {
    destinationMarker.getElement().setAttribute('aria-label', place.label);
    destinationMarker.setLngLat([place.lon, place.lat]);
  }
}

function flyTo(coords: MapCoords, zoom?: number) {
  if (!map) return;
  map.flyTo({
    center: [coords.lon, coords.lat],
    zoom: zoom ?? Math.max(map.getZoom(), 14),
    essential: true,
    duration: 750,
  });
}

function zoomIn() {
  map?.zoomIn({ duration: 220 });
}

function zoomOut() {
  map?.zoomOut({ duration: 220 });
}

function resetNorth() {
  map?.easeTo({ bearing: 0, pitch: 0, duration: 300 });
}

function reloadStyle() {
  if (!map) return;
  tileErrorCount = 0;
  emit('statusChange', 'loading');
  map.setStyle(props.styleUrl);
}

function resize() {
  map?.resize();
}

defineExpose({ flyTo, zoomIn, zoomOut, resetNorth, reloadStyle, resize });

onMounted(() => {
  if (!container.value) return;

  emit('statusChange', 'loading');

  map = new maplibregl.Map({
    container: container.value,
    style: props.styleUrl,
    center: [props.initialViewport.center.lon, props.initialViewport.center.lat],
    zoom: props.initialViewport.zoom,
    bearing: props.initialViewport.bearing,
    attributionControl: { compact: true },
  });

  map.addControl(new maplibregl.ScaleControl({ maxWidth: 96, unit: 'metric' }), 'bottom-left');

  // Force MapLibre à suivre la taille réelle du conteneur Ionic (évite le canvas tronqué au démarrage)
  requestAnimationFrame(() => {
    map?.resize();
  });
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      map?.resize();
    });
    resizeObserver.observe(container.value);
  }

  map.on('load', () => {
    hasLoadedOnce = true;
    tileErrorCount = 0;
    map?.resize();
    emit('statusChange', 'ready');
    updateUserMarker(props.userLocation);
    updateDestinationMarker(props.selectedPlace);
  });

  map.on('sourcedata', event => {
    if (event.isSourceLoaded && hasLoadedOnce) {
      tileErrorCount = 0;
      emit('statusChange', 'ready');
    }
  });

  map.on('error', () => {
    tileErrorCount += 1;
    if (!hasLoadedOnce || tileErrorCount >= 2) {
      emit('statusChange', 'error');
    }
  });

  map.on('moveend', () => {
    if (!map) return;
    const center = map.getCenter();
    emit('viewportChange', {
      center: { lat: center.lat, lon: center.lng },
      zoom: map.getZoom(),
      bearing: map.getBearing(),
    });
  });

  map.on('rotate', () => {
    if (!map) return;
    emit('bearingChange', map.getBearing());
  });
});

watch(() => props.userLocation, coords => updateUserMarker(coords));
watch(() => props.selectedPlace, place => updateDestinationMarker(place));

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  userMarker?.remove();
  destinationMarker?.remove();
  map?.remove();
  map = null;
});
</script>

<template>
  <div ref="container" class="fr-map-canvas" :aria-label="fr.map.ariaLabel" />
</template>

<style scoped>
.fr-map-canvas {
  width: 100%;
  height: 100%;
  background: var(--map-bg);
}
</style>
