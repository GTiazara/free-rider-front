<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import maplibregl from 'maplibre-gl';
import type { GeoJSON } from 'geojson';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, MapCoords, MapStatus, MapViewportState } from '@/types/geo';
import type { RouteOption, RouteOriginMode } from '@/types/routing';
import { buildRouteFeatureCollection, collectRoutePoints } from '@/utils/routeGeometry';

const ROUTE_SOURCE_ID = 'fr-routes';
const SECONDARY_CASING_LAYER_ID = 'fr-routes-secondary-casing';
const SECONDARY_LINE_LAYER_ID = 'fr-routes-secondary-line';
const SELECTED_CASING_LAYER_ID = 'fr-routes-selected-casing';
const SELECTED_LINE_LAYER_ID = 'fr-routes-selected-line';

const props = withDefaults(
  defineProps<{
    styleUrl: string;
    initialViewport: MapViewportState;
    userLocation: MapCoords | null;
    selectedPlace: GeocodingPlace | null;
    routes?: readonly RouteOption[];
    selectedRouteId?: string | null;
    routeOriginMode?: RouteOriginMode;
    routePaddingBottom?: number;
  }>(),
  {
    routes: () => [],
    selectedRouteId: null,
    routeOriginMode: 'center',
    routePaddingBottom: 320,
  },
);

const emit = defineEmits<{
  (e: 'statusChange', status: MapStatus): void;
  (e: 'viewportChange', viewport: MapViewportState): void;
  (e: 'bearingChange', bearing: number): void;
}>();

const container = ref<HTMLDivElement | null>(null);
let map: maplibregl.Map | null = null;
let userMarker: maplibregl.Marker | null = null;
let destinationMarker: maplibregl.Marker | null = null;
let routeOriginMarker: maplibregl.Marker | null = null;
let resizeObserver: ResizeObserver | null = null;
let hasLoadedOnce = false;
let styleReady = false;
let tileErrorCount = 0;
let fitFrame: number | null = null;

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

function selectedRouteStart(): MapCoords | null {
  const selected =
    props.routes.find(route => route.id === props.selectedRouteId) ?? props.routes[0];
  const first = selected?.geometry[0];
  if (!first || !Number.isFinite(first.lat) || !Number.isFinite(first.lon)) return null;
  return first;
}

function updateRouteOriginMarker() {
  if (!map) return;
  const start = props.routeOriginMode === 'center' ? selectedRouteStart() : null;
  if (!start) {
    routeOriginMarker?.remove();
    routeOriginMarker = null;
    return;
  }
  if (!routeOriginMarker) {
    const el = document.createElement('div');
    el.className = 'fr-route-origin-marker';
    el.setAttribute('aria-label', fr.routing.departureMarker);
    routeOriginMarker = new maplibregl.Marker({ element: el })
      .setLngLat([start.lon, start.lat])
      .addTo(map);
  } else {
    routeOriginMarker.setLngLat([start.lon, start.lat]);
  }
}

function routeGeoJson(): GeoJSON {
  return buildRouteFeatureCollection(props.routes, props.selectedRouteId) as unknown as GeoJSON;
}

function ensureRouteLayers() {
  if (!map || !styleReady) return;

  const existingSource = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (!existingSource) {
    map.addSource(ROUTE_SOURCE_ID, { type: 'geojson', data: routeGeoJson() });
  } else {
    existingSource.setData(routeGeoJson());
  }

  if (!map.getLayer(SECONDARY_CASING_LAYER_ID)) {
    map.addLayer({
      id: SECONDARY_CASING_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'selected'], false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': 7,
        'line-opacity': 0.85,
      },
    });
  }

  if (!map.getLayer(SECONDARY_LINE_LAYER_ID)) {
    map.addLayer({
      id: SECONDARY_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'selected'], false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#64748b',
        'line-width': 3.5,
        'line-dasharray': [1.5, 1.5],
      },
    });
  }

  if (!map.getLayer(SELECTED_CASING_LAYER_ID)) {
    map.addLayer({
      id: SELECTED_CASING_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'selected'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': 10,
        'line-opacity': 0.95,
      },
    });
  }

  if (!map.getLayer(SELECTED_LINE_LAYER_ID)) {
    map.addLayer({
      id: SELECTED_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'selected'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#0d9488',
        'line-width': 6,
      },
    });
  }
}

function syncRouteLayers() {
  if (!map || !styleReady) return;
  ensureRouteLayers();
}

function fitRouteBounds() {
  if (!map) return;
  const points = collectRoutePoints(props.routes);
  if (points.length === 0) return;

  const bounds = new maplibregl.LngLatBounds();
  for (const point of points) {
    bounds.extend(point);
  }
  map.fitBounds(bounds, {
    padding: {
      top: 132,
      bottom: Math.max(140, props.routePaddingBottom),
      left: 28,
      right: 28,
    },
    maxZoom: 15,
    duration: 700,
  });
}

function cancelScheduledFit() {
  if (fitFrame !== null) {
    window.cancelAnimationFrame(fitFrame);
    fitFrame = null;
  }
}

// Le panneau mesure sa hauteur réelle après le rendu des itinéraires : on décale le
// cadrage d'une frame pour utiliser la marge basse définitive et garder la destination visible.
function scheduleFitRouteBounds() {
  cancelScheduledFit();
  fitFrame = window.requestAnimationFrame(() => {
    fitFrame = null;
    fitRouteBounds();
  });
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
  styleReady = false;
  emit('statusChange', 'loading');
  map.setStyle(props.styleUrl);
}

function resize() {
  map?.resize();
}

defineExpose({ flyTo, zoomIn, zoomOut, resetNorth, reloadStyle, resize, fitRouteBounds });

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

  map.on('style.load', () => {
    styleReady = true;
    ensureRouteLayers();
    updateRouteOriginMarker();
  });

  map.on('load', () => {
    hasLoadedOnce = true;
    styleReady = true;
    tileErrorCount = 0;
    map?.resize();
    emit('statusChange', 'ready');
    ensureRouteLayers();
    updateUserMarker(props.userLocation);
    updateDestinationMarker(props.selectedPlace);
    updateRouteOriginMarker();
    if (props.routes.length > 0) {
      fitRouteBounds();
    }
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

watch(
  () => props.userLocation,
  coords => updateUserMarker(coords),
);
watch(
  () => props.selectedPlace,
  place => updateDestinationMarker(place),
);
watch(
  () => [props.routes, props.routePaddingBottom] as const,
  ([routes]) => {
    syncRouteLayers();
    updateRouteOriginMarker();
    if (routes.length > 0) {
      scheduleFitRouteBounds();
    } else {
      cancelScheduledFit();
    }
  },
);
watch(
  () => props.selectedRouteId,
  () => {
    syncRouteLayers();
    updateRouteOriginMarker();
  },
);
watch(
  () => props.routeOriginMode,
  () => {
    updateRouteOriginMarker();
  },
);

onBeforeUnmount(() => {
  cancelScheduledFit();
  resizeObserver?.disconnect();
  resizeObserver = null;
  userMarker?.remove();
  destinationMarker?.remove();
  routeOriginMarker?.remove();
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
