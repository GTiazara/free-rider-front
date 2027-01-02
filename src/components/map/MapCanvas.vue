<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import maplibregl from 'maplibre-gl';
import type { GeoJSON } from 'geojson';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace, MapCoords, MapStatus, MapViewportState } from '@/types/geo';
import type { NearbyPoi, PoiMapResults } from '@/types/poi';
import type { RouteOption, RouteOriginMode } from '@/types/routing';
import { formatDistance } from '@/utils/formatters';
import { createNavigationMarkerSymbol } from '@/utils/navigationMarkerSymbol';
import { splitNavigationRoute } from '@/utils/navigationRouteSegments';
import type { NavigationMarkerStyle } from '@/utils/navigationPresentation';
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
const NAVIGATION_SOURCE_ID = 'fr-navigation-route';
const NAVIGATION_TRAVELED_CASING_LAYER_ID = 'fr-navigation-traveled-casing';
const NAVIGATION_TRAVELED_LINE_LAYER_ID = 'fr-navigation-traveled-line';
const NAVIGATION_REMAINING_CASING_LAYER_ID = 'fr-navigation-remaining-casing';
const NAVIGATION_REMAINING_LINE_LAYER_ID = 'fr-navigation-remaining-line';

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
    navigationProgressSegmentIndex?: number | null;
    navigationSnappedPoint?: MapCoords | null;
    navigationMarkerStyle?: NavigationMarkerStyle;
    navigationZoom?: number;
    navigationPitch?: number;
    navigationPadding?: {
      top?: number;
      right?: number;
      bottom?: number;
      left?: number;
    } | null;
    poiResults?: PoiMapResults | null;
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
    navigationProgressSegmentIndex: null,
    navigationSnappedPoint: null,
    navigationMarkerStyle: 'classic',
    navigationZoom: 17,
    navigationPitch: 52,
    navigationPadding: null,
    poiResults: null,
  },
);

const emit = defineEmits<{
  (e: 'statusChange', status: MapStatus): void;
  (e: 'viewportChange', viewport: MapViewportState): void;
  (e: 'bearingChange', bearing: number): void;
  (e: 'navigationFollowChange', following: boolean): void;
  (e: 'poiSelect', poi: NearbyPoi): void;
}>();

const container = ref<HTMLDivElement | null>(null);
// Attributs d'observabilité pour vérifier le rendu MapLibre (E2E) sans
// exposer l'instance de carte.
const navigationPortions = ref<'none' | 'remaining' | 'traveled' | 'traveled-and-remaining'>('none');
const appliedNavigationPitch = ref<number | null>(null);
let map: maplibregl.Map | null = null;
let userMarker: maplibregl.Marker | null = null;
let destinationMarker: maplibregl.Marker | null = null;
let routeOriginMarker: maplibregl.Marker | null = null;
let poiMarkers: Array<{ marker: maplibregl.Marker; element: HTMLButtonElement; id: string }> = [];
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
  arrow.dataset.markerStyle = props.navigationMarkerStyle;
  arrow.appendChild(createNavigationMarkerSymbol(props.navigationMarkerStyle));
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
  const markerStyle = props.navigationMarkerStyle;
  el.dataset.markerStyle = markerStyle;
  el.setAttribute(
    'aria-label',
    props.navigationActive ? fr.navigation.markerStyles[markerStyle] : fr.status.gpsActive,
  );
  const arrow = el.querySelector<HTMLElement>('.fr-user-marker-arrow');
  if (!arrow) return;
  if (arrow.dataset.markerStyle !== markerStyle) {
    arrow.replaceChildren(createNavigationMarkerSymbol(markerStyle));
    arrow.dataset.markerStyle = markerStyle;
  }
  const headingSource = headingOverride !== undefined ? headingOverride : props.navigationHeading;
  const hasHeading = typeof headingSource === 'number' && Number.isFinite(headingSource);
  const heading = hasHeading ? normalizeBearing(headingSource) : null;
  const mapBearing = normalizeBearing(currentMapBearing());
  // La caméra de navigation est déjà orientée « cap en haut » (bearing =
  // heading) : le marqueur reste aligné sur le haut de l’écran et suit les
  // rotations manuelles de la carte.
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
  appliedNavigationPitch.value = Math.round(pose.pitch * 10) / 10;
  map.jumpTo({
    center: [pose.lon, pose.lat],
    zoom: pose.zoom,
    pitch: pose.pitch,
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
    props.navigationPitch,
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
      Math.abs(poseAnimationTo.zoom - target.zoom) < 0.001 &&
      Math.abs(poseAnimationTo.pitch - target.pitch) < 0.01;
    if (sameTarget) return;
  }
  cancelPoseAnimation();
  const from = { ...renderedPose };
  const distance = haversineDistanceMeters(from, target);
  const headingDelta = Math.abs((((from.heading - target.heading) % 360) + 540) % 360 - 180);
  if (
    distance < 0.01 &&
    headingDelta < 0.01 &&
    Math.abs(from.zoom - target.zoom) < 0.001 &&
    Math.abs(from.pitch - target.pitch) < 0.01
  ) {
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

function isSelectedPoiPlace(place: GeocodingPlace | null): boolean {
  if (!place) return false;
  return Boolean(props.poiResults?.pois.some(poi => poi.id === place.id));
}

function updateDestinationMarker(place: GeocodingPlace | null) {
  if (!map) return;
  // Un repère de station-service sélectionné est déjà mis en évidence par sa
  // classe dédiée : on évite de superposer le marqueur de destination générique.
  if (!place || isSelectedPoiPlace(place)) {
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

function createPoiMarkerElement(poi: NearbyPoi): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'fr-poi-marker';
  el.dataset.poiId = poi.id;
  el.title = poi.name;
  el.setAttribute(
    'aria-label',
    fr.explore.markerAriaLabel
      .replace('{name}', poi.name)
      .replace('{distance}', formatDistance(poi.distanceMeters)),
  );
  el.setAttribute('aria-pressed', 'false');

  const icon = document.createElement('span');
  icon.className = 'fr-poi-marker-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22h12"/><path d="M4 9h10"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.83a2 2 0 0 0-.59-1.42L18 5"/></svg>';
  el.appendChild(icon);

  el.addEventListener('click', event => {
    event.stopPropagation();
    emit('poiSelect', poi);
  });
  return el;
}

function clearPoiMarkers() {
  for (const entry of poiMarkers) {
    entry.marker.remove();
  }
  poiMarkers = [];
}

function syncSelectedPoiMarker() {
  const selectedId = props.selectedPlace?.id ?? null;
  for (const entry of poiMarkers) {
    const selected = entry.id === selectedId;
    entry.element.classList.toggle('fr-poi-marker--selected', selected);
    entry.element.setAttribute('aria-pressed', String(selected));
  }
}

function syncPoiMarkers() {
  clearPoiMarkers();
  if (!map || props.navigationActive) return;

  for (const poi of props.poiResults?.pois ?? []) {
    if (!Number.isFinite(poi.lat) || !Number.isFinite(poi.lon)) continue;
    const element = createPoiMarkerElement(poi);
    const marker = new maplibregl.Marker({ element, anchor: 'center' })
      .setLngLat([poi.lon, poi.lat])
      .addTo(map);
    poiMarkers.push({ marker, element, id: poi.id });
  }
  syncSelectedPoiMarker();
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function fitPoiResults(
  pois: readonly NearbyPoi[],
  origin: MapCoords | null,
  topPaddingOverride?: number,
): boolean {
  // Le cadrage carte ne dépend pas du chargement du style externe : en cas
  // d'indisponibilité des tuiles, les repères restent cadrés et cliquables.
  if (!map || props.navigationActive || pois.length === 0) return false;
  map.resize();
  const container = map.getContainer();
  const width = container.clientWidth;
  const height = container.clientHeight;
  const isWide = width >= 768;
  const topPadding =
    topPaddingOverride && topPaddingOverride > 0
      ? Math.round(topPaddingOverride)
      : isWide
        ? 148
        : 168;
  const bottomPadding = isWide
    ? 148
    : Math.min(236, Math.max(172, Math.round(height * 0.3)));
  // La barre d'outils verticale occupe le bord gauche sur grand écran et le bord
  // droit sur mobile : réserver la marge correspondante pour ne pas masquer un repère.
  const leftPadding = isWide ? 86 : 36;
  const rightPadding = isWide ? 72 : 86;
  // Pendant une transition d'onglet Ionic, le conteneur peut avoir une taille
  // transitoire trop petite : ne pas figer un cadrage erroné, réessayer à l'entrée.
  if (width < leftPadding + rightPadding + 80) return false;
  if (height < topPadding + bottomPadding + 80) return false;

  const bounds = new maplibregl.LngLatBounds();
  let pointCount = 0;
  for (const poi of pois) {
    if (!Number.isFinite(poi.lat) || !Number.isFinite(poi.lon)) continue;
    bounds.extend([poi.lon, poi.lat]);
    pointCount += 1;
  }
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)) {
    bounds.extend([origin.lon, origin.lat]);
    pointCount += 1;
  }
  if (pointCount === 0) return false;

  map.fitBounds(bounds, {
    padding: {
      top: topPadding,
      bottom: bottomPadding,
      left: leftPadding,
      right: rightPadding,
    },
    maxZoom: 14,
    duration: prefersReducedMotion() ? 0 : 600,
  });
  return true;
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

function navigationRouteGeoJson(): GeoJSON {
  const route =
    props.routes.find(option => option.id === props.selectedRouteId) ?? props.routes[0];
  const segments = props.navigationActive && route
    ? splitNavigationRoute(
        route.geometry,
        props.navigationProgressSegmentIndex,
        props.navigationSnappedPoint,
      )
    : { traveled: [], remaining: [] };
  if (!props.navigationActive || !route) {
    navigationPortions.value = 'none';
  } else {
    const hasTraveled = segments.traveled.length >= 2;
    const hasRemaining = segments.remaining.length >= 2;
    navigationPortions.value =
      hasTraveled && hasRemaining
        ? 'traveled-and-remaining'
        : hasTraveled
          ? 'traveled'
          : hasRemaining
            ? 'remaining'
            : 'none';
  }
  const features = [
    { portion: 'traveled', points: segments.traveled },
    { portion: 'remaining', points: segments.remaining },
  ]
    .filter(segment => segment.points.length >= 2)
    .map(segment => ({
      type: 'Feature',
      properties: { portion: segment.portion },
      geometry: {
        type: 'LineString',
        coordinates: segment.points.map(point => [point.lon, point.lat]),
      },
    }));
  return { type: 'FeatureCollection', features } as unknown as GeoJSON;
}

function ensureRouteLayers() {
  if (!map || !styleReady) return;

  const existingSource = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (!existingSource) {
    map.addSource(ROUTE_SOURCE_ID, { type: 'geojson', data: routeGeoJson() });
  } else {
    existingSource.setData(routeGeoJson());
  }

  const navigationSource = map.getSource(NAVIGATION_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (!navigationSource) {
    map.addSource(NAVIGATION_SOURCE_ID, { type: 'geojson', data: navigationRouteGeoJson() });
  } else {
    navigationSource.setData(navigationRouteGeoJson());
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

  if (!map.getLayer(NAVIGATION_TRAVELED_CASING_LAYER_ID)) {
    map.addLayer({
      id: NAVIGATION_TRAVELED_CASING_LAYER_ID,
      type: 'line',
      source: NAVIGATION_SOURCE_ID,
      filter: ['==', ['get', 'portion'], 'traveled'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0f172a', 'line-width': 9, 'line-opacity': 0.62 },
    });
  }
  if (!map.getLayer(NAVIGATION_TRAVELED_LINE_LAYER_ID)) {
    map.addLayer({
      id: NAVIGATION_TRAVELED_LINE_LAYER_ID,
      type: 'line',
      source: NAVIGATION_SOURCE_ID,
      filter: ['==', ['get', 'portion'], 'traveled'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#94a3b8',
        'line-width': 5,
        'line-opacity': 0.88,
        'line-dasharray': [1.5, 1.4],
      },
    });
  }
  if (!map.getLayer(NAVIGATION_REMAINING_CASING_LAYER_ID)) {
    map.addLayer({
      id: NAVIGATION_REMAINING_CASING_LAYER_ID,
      type: 'line',
      source: NAVIGATION_SOURCE_ID,
      filter: ['==', ['get', 'portion'], 'remaining'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0f172a', 'line-width': 11, 'line-opacity': 0.72 },
    });
  }
  if (!map.getLayer(NAVIGATION_REMAINING_LINE_LAYER_ID)) {
    map.addLayer({
      id: NAVIGATION_REMAINING_LINE_LAYER_ID,
      type: 'line',
      source: NAVIGATION_SOURCE_ID,
      filter: ['==', ['get', 'portion'], 'remaining'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#38bdf8', 'line-width': 7, 'line-opacity': 1 },
    });
  }

  const selectedVisibility = props.navigationActive ? 'none' : 'visible';
  for (const layerId of [SELECTED_CASING_LAYER_ID, SELECTED_LINE_LAYER_ID]) {
    map.setLayoutProperty(layerId, 'visibility', selectedVisibility);
  }
  const navigationVisibility = props.navigationActive ? 'visible' : 'none';
  for (const layerId of [
    NAVIGATION_TRAVELED_CASING_LAYER_ID,
    NAVIGATION_TRAVELED_LINE_LAYER_ID,
    NAVIGATION_REMAINING_CASING_LAYER_ID,
    NAVIGATION_REMAINING_LINE_LAYER_ID,
  ]) {
    map.setLayoutProperty(layerId, 'visibility', navigationVisibility);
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
  appliedNavigationPitch.value = 0;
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
  fitPoiResults,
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
  syncPoiMarkers();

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
      appliedNavigationPitch.value = 0;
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
  () => props.navigationPitch,
  () => {
    if (props.navigationActive && renderedPose) {
      startNavigationPoseUpdate(false);
    }
  },
);
watch(
  () => props.navigationMarkerStyle,
  () => updateUserMarker(),
);
watch(
  () => [
    props.navigationActive,
    props.navigationProgressSegmentIndex,
    props.navigationSnappedPoint,
  ] as const,
  () => syncRouteLayers(),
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
  place => {
    updateDestinationMarker(place);
    syncSelectedPoiMarker();
  },
);
watch(
  () => [props.poiResults, props.navigationActive] as const,
  () => {
    syncPoiMarkers();
    updateDestinationMarker(props.selectedPlace);
  },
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
  clearPoiMarkers();
  userMarker?.remove();
  destinationMarker?.remove();
  routeOriginMarker?.remove();
  map?.remove();
  map = null;
});
</script>

<template>
  <div
    ref="container"
    class="fr-map-canvas"
    :aria-label="fr.map.ariaLabel"
    :data-navigation-portions="navigationPortions"
    :data-map-pitch="appliedNavigationPitch ?? ''"
  />
</template>

<style scoped>
.fr-map-canvas {
  width: 100%;
  height: 100%;
  background: var(--map-bg);
}
</style>
