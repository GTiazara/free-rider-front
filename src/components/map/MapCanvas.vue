<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import maplibregl from 'maplibre-gl';
import type { GeoJSON } from 'geojson';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, MapCoords, MapStatus, MapViewportState } from '@/types/geo';
import type { RouteOption, RouteOriginMode } from '@/types/routing';
import { haversineDistanceMeters, normalizeBearing } from '@/utils/navigation';
import {
  computeNavigationCameraPadding,
  computeSmoothingDurationMs,
  createNavigationPose,
  easeOutCubic,
  interpolateNavigationPose,
  resolveMarkerRotation,
  type NavigationCameraPadding,
  type NavigationPose,
} from '@/utils/navigationSmoothing';
import { collectRoutePoints, createRouteFeatureCollectionMemo } from '@/utils/routeGeometry';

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
    routePaddingRight?: number;
    navigationActive?: boolean;
    navigationPosition?: MapCoords | null;
    navigationHeading?: number | null;
    navigationSpeedMetersPerSecond?: number | null;
    navigationZoom?: number;
    navigationPitch?: number;
    navigationPadding?: {
      top?: number;
      right?: number;
      bottom?: number;
      left?: number;
    } | null;
  }>(),
  {
    routes: () => [],
    selectedRouteId: null,
    routeOriginMode: 'center',
    routePaddingBottom: 320,
    routePaddingRight: 28,
    navigationActive: false,
    navigationPosition: null,
    navigationHeading: null,
    navigationSpeedMetersPerSecond: null,
    navigationZoom: 17,
    navigationPitch: 52,
    navigationPadding: null,
  },
);

const emit = defineEmits<{
  (e: 'statusChange', status: MapStatus): void;
  (e: 'viewportChange', viewport: MapViewportState): void;
  (e: 'bearingChange', bearing: number): void;
  (e: 'navigationFollowChange', following: boolean): void;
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
// Suivi automatique de la caméra de navigation : suspendu dès que l'utilisateur
// déplace ou zoome lui-même la carte, réactivé par Recentrer ou au redémarrage.
let navigationFollowing = true;
// Pose de navigation lissée (position, cap, zoom) interpolée à chaque frame :
// le marqueur et la caméra partagent exactement la même pose, sans saut.
let renderedPose: NavigationPose | null = null;
let poseFrame: number | null = null;
let poseAnimationFrom: NavigationPose | null = null;
let poseAnimationTo: NavigationPose | null = null;
let poseAnimationStart = 0;
let poseAnimationDuration = 0;

function currentUserCoords(): MapCoords | null {
  if (props.navigationActive) {
    if (renderedPose) return { lat: renderedPose.lat, lon: renderedPose.lon };
    if (props.navigationPosition) return props.navigationPosition;
  }
  return props.userLocation;
}

function createUserMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'fr-user-marker';
  el.setAttribute('aria-label', fr.status.gpsActive);
  const arrow = document.createElement('span');
  arrow.className = 'fr-user-marker-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  el.appendChild(arrow);
  return el;
}

function currentMapBearing(): number {
  const bearing = map?.getBearing();
  return typeof bearing === 'number' && Number.isFinite(bearing) ? bearing : 0;
}

function syncUserMarkerMode(headingOverride?: number | null) {
  if (!userMarker) return;
  const el = userMarker.getElement();
  el.classList.toggle('fr-user-marker--navigating', props.navigationActive);
  const arrow = el.querySelector<HTMLElement>('.fr-user-marker-arrow');
  if (!arrow) return;
  const headingSource = headingOverride !== undefined ? headingOverride : props.navigationHeading;
  const hasHeading = typeof headingSource === 'number' && Number.isFinite(headingSource);
  const heading = hasHeading ? normalizeBearing(headingSource) : null;
  const mapBearing = normalizeBearing(currentMapBearing());
  // La caméra de navigation est déjà orientée « cap en haut » (bearing =
  // heading) : la flèche doit rester alignée sur le haut de l'écran, et
  // suivre la rotation réelle de la carte si l'utilisateur la fait pivoter.
  const rotation = resolveMarkerRotation(heading, mapBearing);
  const displayedRotation = Math.round(rotation * 100) / 100;
  arrow.style.transform = `rotate(${displayedRotation}deg)`;
  el.dataset.heading = heading === null ? '' : heading.toFixed(2);
  el.dataset.mapBearing = mapBearing.toFixed(2);
  el.dataset.arrowRotation = displayedRotation.toFixed(2);
}

function updateUserMarker(
  coords: MapCoords | null = currentUserCoords(),
  headingOverride?: number | null,
) {
  if (!map) return;
  if (!coords) {
    userMarker?.remove();
    userMarker = null;
    return;
  }
  if (!userMarker) {
    userMarker = new maplibregl.Marker({ element: createUserMarkerElement() })
      .setLngLat([coords.lon, coords.lat])
      .addTo(map);
  } else {
    userMarker.setLngLat([coords.lon, coords.lat]);
  }
  syncUserMarkerMode(headingOverride);
}

function setNavigationFollowing(following: boolean) {
  if (navigationFollowing === following) return;
  navigationFollowing = following;
  emit('navigationFollowChange', following);
}

function handleUserCameraInteraction(event?: { originalEvent?: unknown }) {
  if (!props.navigationActive) return;
  // `originalEvent` n'est renseigné que pour les gestes utilisateur ; les
  // `jumpTo`/`fitBounds` programmatiques ne doivent pas suspendre le suivi.
  if (!event?.originalEvent) return;
  setNavigationFollowing(false);
}

function navigationPaddingValues(): NavigationCameraPadding {
  const topInset = Math.max(0, props.navigationPadding?.top ?? 148);
  const bottomInset = Math.max(0, props.navigationPadding?.bottom ?? 96);
  const left = Math.max(0, props.navigationPadding?.left ?? 28);
  const right = Math.max(0, props.navigationPadding?.right ?? 28);
  const containerHeight = map?.getContainer().clientHeight || 0;
  return computeNavigationCameraPadding({
    viewportHeight: containerHeight || (typeof window !== 'undefined' ? window.innerHeight : 640),
    topInset,
    bottomInset,
    left,
    right,
  });
}

function currentTimeMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function applyCameraPose(pose: NavigationPose) {
  if (!map || !props.navigationActive) return;
  map.jumpTo({
    center: [pose.lon, pose.lat],
    zoom: pose.zoom,
    pitch: props.navigationPitch,
    bearing: pose.heading,
    padding: navigationPaddingValues(),
  });
}

function applyRenderedPose(pose: NavigationPose) {
  renderedPose = pose;
  if (props.navigationActive) {
    if (navigationFollowing) applyCameraPose(pose);
    updateUserMarker({ lat: pose.lat, lon: pose.lon }, pose.heading);
  } else {
    updateUserMarker({ lat: pose.lat, lon: pose.lon }, pose.heading);
  }
}

function resolveTargetPose(): NavigationPose | null {
  if (!props.navigationActive) return null;
  const position = props.navigationPosition ?? props.userLocation;
  if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lon)) return null;
  const mapBearing = map && Number.isFinite(map.getBearing()) ? map.getBearing() : 0;
  const fallbackHeading = renderedPose?.heading ?? mapBearing;
  return createNavigationPose(
    position,
    props.navigationHeading,
    props.navigationSpeedMetersPerSecond,
    fallbackHeading,
    props.navigationZoom,
  );
}

function cancelPoseAnimation() {
  if (poseFrame !== null) {
    window.cancelAnimationFrame(poseFrame);
    poseFrame = null;
  }
  poseAnimationFrom = null;
  poseAnimationTo = null;
}

function startNavigationPoseUpdate(immediate = false) {
  if (!props.navigationActive) return;
  const target = resolveTargetPose();
  if (!target) return;
  if (immediate || !renderedPose) {
    cancelPoseAnimation();
    applyRenderedPose(target);
    return;
  }
  if (poseAnimationFrom && poseAnimationTo) {
    const sameTarget =
      haversineDistanceMeters(poseAnimationTo, target) < 0.01 &&
      Math.abs(
        ((((poseAnimationTo.heading - target.heading) % 360) + 540) % 360) - 180,
      ) < 0.01 &&
      Math.abs(poseAnimationTo.zoom - target.zoom) < 0.001;
    if (sameTarget) return;
  }
  cancelPoseAnimation();
  const from = { ...renderedPose };
  const distance = haversineDistanceMeters(from, target);
  const headingDelta = Math.abs((((from.heading - target.heading) % 360) + 540) % 360 - 180);
  if (distance < 0.01 && headingDelta < 0.01 && Math.abs(from.zoom - target.zoom) < 0.001) {
    applyRenderedPose(target);
    return;
  }
  poseAnimationFrom = from;
  poseAnimationTo = target;
  poseAnimationDuration = computeSmoothingDurationMs(
    distance,
    props.navigationSpeedMetersPerSecond,
  );
  poseAnimationStart = currentTimeMs();
  const step = () => {
    poseFrame = null;
    if (!props.navigationActive || !poseAnimationFrom || !poseAnimationTo) return;
    const elapsed = Math.max(0, currentTimeMs() - poseAnimationStart);
    const progress = poseAnimationDuration > 0 ? Math.min(1, elapsed / poseAnimationDuration) : 1;
    if (progress >= 1) {
      const finalPose = poseAnimationTo;
      cancelPoseAnimation();
      applyRenderedPose(finalPose);
      return;
    }
    const pose = interpolateNavigationPose(poseAnimationFrom, poseAnimationTo, easeOutCubic(progress));
    applyRenderedPose(pose);
    poseFrame = window.requestAnimationFrame(step);
  };
  poseFrame = window.requestAnimationFrame(step);
}

function syncNavigationCameraImmediate() {
  if (!props.navigationActive) return;
  const target = resolveTargetPose();
  if (!target) return;
  if (!renderedPose) renderedPose = target;
  if (navigationFollowing) applyCameraPose(renderedPose);
  updateUserMarker({ lat: renderedPose.lat, lon: renderedPose.lon }, renderedPose.heading);
}

function recenterNavigation() {
  if (!props.navigationActive) return;
  setNavigationFollowing(true);
  cancelPoseAnimation();
  const target = resolveTargetPose();
  if (target) {
    applyRenderedPose(target);
  } else if (map) {
    map.easeTo({ pitch: props.navigationPitch, bearing: 0, duration: 300, essential: true });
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

// Mémoïse le GeoJSON des itinéraires par références (routes, sélection) : les
// mises à jour de position GPS ne reconstruisent plus les tableaux de coordonnées.
const routeCollectionMemo = createRouteFeatureCollectionMemo();

function routeGeoJson(): GeoJSON {
  return routeCollectionMemo.build(
    props.routes,
    props.selectedRouteId,
  ) as unknown as GeoJSON;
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
  if (!map || props.navigationActive) return;
  const points = collectRoutePoints(props.routes);
  if (points.length === 0) return;

  const bounds = new maplibregl.LngLatBounds();
  for (const point of points) {
    bounds.extend(point);
  }
  // Garde toujours une zone cartographique exploitable : un panneau très haut sur petit
  // écran ne doit pas faire dégénérer le cadrage MapLibre (centre/zoom incohérents).
  const mapContainer = map.getContainer();
  const containerHeight = mapContainer.clientHeight || window.innerHeight;
  const containerWidth = mapContainer.clientWidth || window.innerWidth;
  const topPadding = 132;
  const minVisibleHeight = 180;
  const maxBottomPadding = Math.max(140, containerHeight - topPadding - minVisibleHeight);
  const bottomPadding = Math.min(
    Math.max(140, props.routePaddingBottom),
    maxBottomPadding,
  );
  const maxRightPadding = Math.max(28, containerWidth - 28 * 2 - 160);
  const rightPadding = Math.min(Math.max(28, props.routePaddingRight), maxRightPadding);
  map.fitBounds(bounds, {
    padding: {
      top: topPadding,
      bottom: bottomPadding,
      left: 28,
      right: rightPadding,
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
  if (props.navigationActive) return;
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

defineExpose({
  flyTo,
  zoomIn,
  zoomOut,
  resetNorth,
  reloadStyle,
  resize,
  fitRouteBounds,
  recenterNavigation,
});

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
    updateUserMarker();
    updateDestinationMarker(props.selectedPlace);
    updateRouteOriginMarker();
    syncNavigationCameraImmediate();
  });

  map.on('load', () => {
    hasLoadedOnce = true;
    styleReady = true;
    tileErrorCount = 0;
    map?.resize();
    emit('statusChange', 'ready');
    ensureRouteLayers();
    updateUserMarker();
    updateDestinationMarker(props.selectedPlace);
    updateRouteOriginMarker();
    if (props.navigationActive) {
      syncNavigationCameraImmediate();
    } else if (props.routes.length > 0) {
      fitRouteBounds();
    }
  });

  // Toute interaction explicite (glisser, molette, pincement, rotation, inclinaison)
  // suspend le suivi automatique afin de laisser l'utilisateur explorer la carte.
  map.on('movestart', handleUserCameraInteraction);
  map.on('dragstart', handleUserCameraInteraction);
  map.on('zoomstart', handleUserCameraInteraction);
  map.on('rotatestart', handleUserCameraInteraction);
  map.on('pitchstart', handleUserCameraInteraction);
  // MapLibre émet parfois `zoomstart` sans `originalEvent` pour un cran de molette
  // isolé (chemin différé) : l'événement `wheel` identifie toujours le geste utilisateur.
  map.on('wheel', event => {
    if (event.originalEvent) handleUserCameraInteraction(event);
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
    // Une rotation manuelle de la carte change l'angle écran de la flèche
    // même sans nouveau relevé GPS : on la réoriente immédiatement.
    syncUserMarkerMode(renderedPose?.heading ?? props.navigationHeading);
  });
});

watch(
  () => props.userLocation,
  () => {
    if (props.navigationActive) {
      startNavigationPoseUpdate(false);
      return;
    }
    updateUserMarker();
  },
);
watch(
  () => props.navigationActive,
  active => {
    if (active) {
      cancelScheduledFit();
      setNavigationFollowing(true);
      renderedPose = null;
      cancelPoseAnimation();
      if (props.navigationPosition || props.userLocation) {
        startNavigationPoseUpdate(true);
      } else {
        updateUserMarker();
      }
    } else {
      cancelPoseAnimation();
      renderedPose = null;
      setNavigationFollowing(true);
      updateUserMarker();
      map?.easeTo({ pitch: 0, bearing: 0, duration: 400 });
    }
  },
);
watch(
  () => props.navigationPosition,
  () => {
    if (!props.navigationActive) {
      updateUserMarker();
      return;
    }
    startNavigationPoseUpdate(false);
  },
);
watch(
  () => props.navigationHeading,
  () => {
    if (props.navigationActive && renderedPose) {
      startNavigationPoseUpdate(false);
      return;
    }
    syncUserMarkerMode();
  },
);
watch(
  () => props.navigationSpeedMetersPerSecond,
  () => {
    if (props.navigationActive && renderedPose) {
      startNavigationPoseUpdate(false);
    }
  },
);
watch(
  () => props.navigationZoom,
  () => {
    if (props.navigationActive && renderedPose) {
      startNavigationPoseUpdate(false);
    }
  },
);
watch(
  () => [
    props.navigationPadding?.top,
    props.navigationPadding?.right,
    props.navigationPadding?.bottom,
    props.navigationPadding?.left,
  ],
  () => {
    if (props.navigationActive && renderedPose && navigationFollowing) {
      applyCameraPose(renderedPose);
    }
  },
);
watch(
  () => props.selectedPlace,
  place => updateDestinationMarker(place),
);
watch(
  () => [props.routes, props.routePaddingBottom, props.routePaddingRight] as const,
  ([routes]) => {
    syncRouteLayers();
    updateRouteOriginMarker();
    if (routes.length > 0 && !props.navigationActive) {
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
  cancelPoseAnimation();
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
