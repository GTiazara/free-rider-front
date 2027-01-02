import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { fr } from '@/i18n/fr';
import type { RouteOption } from '@/types/routing';
import { NAVIGATION_MARKER_STYLES } from '@/utils/navigationPresentation';
import MapCanvas from './MapCanvas.vue';

const maplibre = vi.hoisted(() => {
  const maps: FakeMap[] = [];

  class FakeMarker {
    element: HTMLElement;
    lngLat: [number, number] | null = null;
    map: FakeMap | null = null;
    removed = false;

    constructor(options: { element?: HTMLElement } = {}) {
      this.element = options.element ?? document.createElement('div');
    }

    setLngLat(coords: [number, number]) {
      this.lngLat = coords;
      return this;
    }

    addTo(map: FakeMap) {
      this.map = map;
      map.markers.push(this);
      if (!this.element.isConnected) document.body.appendChild(this.element);
      return this;
    }

    getElement() {
      return this.element;
    }

    remove() {
      this.removed = true;
      this.element.remove();
      if (this.map) {
        const index = this.map.markers.indexOf(this);
        if (index >= 0) this.map.markers.splice(index, 1);
      }
      return this;
    }
  }

  class FakeBounds {
    points: unknown[] = [];
    extend(point: unknown) {
      this.points.push(point);
      return this;
    }
  }

  class FakeScaleControl {
    constructor(_options?: unknown) {}
  }

  class FakeMap {
    container: HTMLElement;
    handlers = new Map<string, Array<(event?: any) => void>>();
    sources = new Map<string, { type: string; data: any; setData: ReturnType<typeof vi.fn> }>();
    layers = new Map<string, any>();
    layout = new Map<string, Record<string, unknown>>();
    markers: FakeMarker[] = [];
    bearing = 0;
    zoom = 15;
    center: { lng: number; lat: number };
    pitch = 0;

    jumpTo = vi.fn((options: any) => {
      if (options.center) this.center = { lng: options.center[0], lat: options.center[1] };
      if (typeof options.zoom === 'number') this.zoom = options.zoom;
      if (typeof options.bearing === 'number') this.bearing = options.bearing;
      if (typeof options.pitch === 'number') this.pitch = options.pitch;
    });
    easeTo = vi.fn((options: any) => {
      if (typeof options.pitch === 'number') this.pitch = options.pitch;
      if (typeof options.bearing === 'number') this.bearing = options.bearing;
    });
    fitBounds = vi.fn();
    flyTo = vi.fn();
    resize = vi.fn();
    remove = vi.fn();
    addControl = vi.fn();
    setStyle = vi.fn();
    addSource = vi.fn((id: string, spec: any) => {
      const entry = {
        type: spec.type,
        data: spec.data,
        setData: vi.fn((data: unknown) => {
          entry.data = data;
        }),
      };
      this.sources.set(id, entry);
    });
    getSource = vi.fn((id: string) => this.sources.get(id));
    addLayer = vi.fn((layer: any) => {
      this.layers.set(layer.id, layer);
    });
    getLayer = vi.fn((id: string) => this.layers.get(id));
    setLayoutProperty = vi.fn((id: string, name: string, value: unknown) => {
      this.layout.set(id, { ...(this.layout.get(id) ?? {}), [name]: value });
    });
    getContainer = vi.fn(() => this.container);
    getBearing = vi.fn(() => this.bearing);
    getCenter = vi.fn(() => this.center);
    getZoom = vi.fn(() => this.zoom);
    on = vi.fn((event: string, handler: (payload?: any) => void) => {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
      return this;
    });

    constructor(options: { container: HTMLElement; center: [number, number]; zoom: number; bearing?: number }) {
      this.container = options.container;
      this.center = { lng: options.center[0], lat: options.center[1] };
      this.zoom = options.zoom;
      this.bearing = options.bearing ?? 0;
      maps.push(this);
    }

    emit(event: string, payload?: unknown) {
      for (const handler of this.handlers.get(event) ?? []) handler(payload);
    }
  }

  return { maps, FakeMap, FakeMarker, FakeBounds, FakeScaleControl };
});

vi.mock('maplibre-gl', () => ({
  default: {
    Map: maplibre.FakeMap,
    Marker: maplibre.FakeMarker,
    LngLatBounds: maplibre.FakeBounds,
    ScaleControl: maplibre.FakeScaleControl,
  },
}));

const A = { lat: 45, lon: 4 };
const B = { lat: 45.01, lon: 4.01 };
const C = { lat: 45.02, lon: 4.02 };
const SNAP = { lat: 45.015, lon: 4.015 };

const route: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 2000,
  durationSeconds: 180,
  geometry: [A, B, C],
};

async function mountCanvas(overrides: Record<string, unknown> = {}) {
  const wrapper = mount(MapCanvas, {
    props: {
      styleUrl: 'https://tiles.example/style.json',
      initialViewport: { center: { lat: 45.76, lon: 4.83 }, zoom: 15, bearing: 0 },
      userLocation: null,
      selectedPlace: null,
      ...overrides,
    },
  });
  const map = maplibre.maps[maplibre.maps.length - 1];
  map.emit('load');
  await nextTick();
  return { wrapper, map };
}

describe('MapCanvas — présentation du guidage', () => {
  beforeEach(() => {
    maplibre.maps.length = 0;
    document.body.innerHTML = '';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('sépare le tracé parcouru et restant, masque le tracé sélectionné et se réinitialise', async () => {
    const { wrapper, map } = await mountCanvas({
      routes: [route],
      selectedRouteId: 'primary',
      navigationActive: true,
      navigationPosition: A,
      navigationHeading: 90,
      navigationProgressSegmentIndex: 1,
      navigationSnappedPoint: SNAP,
    });

    const navigationSource = map.sources.get('fr-navigation-route');
    expect(navigationSource).toBeDefined();
    const features = (navigationSource!.data as { features: any[] }).features;
    expect(features).toHaveLength(2);
    expect(features[0].properties.portion).toBe('traveled');
    expect(features[0].geometry.coordinates).toEqual([
      [A.lon, A.lat],
      [B.lon, B.lat],
      [SNAP.lon, SNAP.lat],
    ]);
    expect(features[1].properties.portion).toBe('remaining');
    expect(features[1].geometry.coordinates).toEqual([
      [SNAP.lon, SNAP.lat],
      [C.lon, C.lat],
    ]);

    expect(map.layers.has('fr-navigation-traveled-casing')).toBe(true);
    expect(map.layers.has('fr-navigation-traveled-line')).toBe(true);
    expect(map.layers.has('fr-navigation-remaining-casing')).toBe(true);
    expect(map.layers.has('fr-navigation-remaining-line')).toBe(true);
    const traveledLayer = map.layers.get('fr-navigation-traveled-line');
    expect(traveledLayer.paint['line-dasharray']).toEqual([1.5, 1.4]);
    expect(map.layers.get('fr-navigation-remaining-line').paint['line-color']).toBe('#38bdf8');
    expect(map.layers.get('fr-navigation-remaining-line').filter).toEqual([
      '==',
      ['get', 'portion'],
      'remaining',
    ]);

    // Les layers de l'itinéraire sélectionné sont masqués pour éviter un doublon.
    expect(map.layout.get('fr-routes-selected-casing')?.visibility).toBe('none');
    expect(map.layout.get('fr-routes-selected-line')?.visibility).toBe('none');
    expect(map.layout.get('fr-navigation-traveled-line')?.visibility).toBe('visible');
    expect(map.layout.get('fr-navigation-remaining-line')?.visibility).toBe('visible');
    expect(wrapper.find('.fr-map-canvas').attributes('data-navigation-portions')).toBe(
      'traveled-and-remaining',
    );

    // La portion parcourue arrive à son terme : seule la portion parcourue reste.
    await wrapper.setProps({ navigationSnappedPoint: C });
    await nextTick();
    const traveledOnly = (navigationSource!.data as { features: any[] }).features;
    expect(traveledOnly).toHaveLength(1);
    expect(traveledOnly[0].properties.portion).toBe('traveled');
    expect(wrapper.find('.fr-map-canvas').attributes('data-navigation-portions')).toBe('traveled');

    // Un recalcul remplace l'itinéraire : la nouvelle géométrie repart en restant.
    const rerouted: RouteOption = {
      ...route,
      id: 'rerouted',
      geometry: [
        { lat: 45.03, lon: 4.03 },
        { lat: 45.04, lon: 4.04 },
      ],
    };
    await wrapper.setProps({
      routes: [rerouted],
      selectedRouteId: 'rerouted',
      navigationProgressSegmentIndex: 0,
      navigationSnappedPoint: { lat: 45.03, lon: 4.03 },
    });
    await nextTick();
    const resetFeatures = (navigationSource!.data as { features: any[] }).features;
    expect(resetFeatures).toHaveLength(1);
    expect(resetFeatures[0].properties.portion).toBe('remaining');
    expect(resetFeatures[0].geometry.coordinates).toEqual([
      [4.03, 45.03],
      [4.04, 45.04],
    ]);
    expect(wrapper.find('.fr-map-canvas').attributes('data-navigation-portions')).toBe(
      'remaining',
    );

    // À l'arrêt du guidage, le tracé sélectionné réapparaît et les portions disparaissent.
    await wrapper.setProps({ navigationActive: false, routes: [route], selectedRouteId: 'primary' });
    await nextTick();
    expect(map.layout.get('fr-routes-selected-line')?.visibility).toBe('visible');
    expect(map.layout.get('fr-navigation-remaining-line')?.visibility).toBe('none');
    expect((navigationSource!.data as { features: any[] }).features).toEqual([]);
    expect(wrapper.find('.fr-map-canvas').attributes('data-navigation-portions')).toBe('none');
    wrapper.unmount();
  });

  it('rend les cinq marqueurs vectoriels, conserve leur rotation relative et met à jour le style', async () => {
    const { wrapper, map } = await mountCanvas({
      userLocation: A,
      selectedPlace: null,
      navigationActive: false,
      navigationHeading: null,
    });

    expect(map.markers).toHaveLength(1);
    const markerElement = document.querySelector('.fr-user-marker') as HTMLElement;
    expect(markerElement).not.toBeNull();
    expect(markerElement.classList.contains('fr-user-marker--navigating')).toBe(false);
    expect(markerElement.getAttribute('aria-label')).toBe(fr.status.gpsActive);
    expect(markerElement.dataset.markerStyle).toBe('classic');

    // Rotation relative au bearing courant de la carte.
    map.bearing = 20;
    await wrapper.setProps({ navigationHeading: 90 });
    await nextTick();
    const arrow = markerElement.querySelector('.fr-user-marker-arrow') as HTMLElement;
    expect(arrow.dataset.markerStyle).toBe('classic');
    expect(arrow.style.transform).toBe('rotate(70deg)');
    expect(markerElement.dataset.heading).toBe('90.00');
    expect(markerElement.dataset.mapBearing).toBe('20.00');
    expect(markerElement.dataset.arrowRotation).toBe('70.00');
    expect(arrow.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    const symbols = new Set<string>();
    for (const style of NAVIGATION_MARKER_STYLES) {
      await wrapper.setProps({ navigationMarkerStyle: style });
      await nextTick();
      const currentArrow = markerElement.querySelector('.fr-user-marker-arrow') as HTMLElement;
      expect(markerElement.dataset.markerStyle).toBe(style);
      expect(currentArrow.dataset.markerStyle).toBe(style);
      expect(map.markers).toHaveLength(1);
      const svg = currentArrow.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.querySelector('path, circle')).not.toBeNull();
      expect(svg?.getAttribute('viewBox')).toBe('0 0 40 40');
      symbols.add(svg?.innerHTML ?? '');
    }
    expect(symbols.size).toBe(NAVIGATION_MARKER_STYLES.length);

    // En guidage actif, le marqueur porte le libellé français du style choisi.
    await wrapper.setProps({
      navigationActive: true,
      navigationPosition: A,
      navigationHeading: 90,
      navigationMarkerStyle: 'motorcycle',
    });
    await nextTick();
    expect(markerElement.classList.contains('fr-user-marker--navigating')).toBe(true);
    expect(markerElement.getAttribute('aria-label')).toBe(fr.navigation.markerStyles.motorcycle);
    expect(map.markers).toHaveLength(1);

    // Une rotation manuelle de la carte réoriente immédiatement la flèche.
    map.bearing = 45;
    map.emit('rotate');
    const rotatedArrow = markerElement.querySelector('.fr-user-marker-arrow') as HTMLElement;
    expect(rotatedArrow.style.transform).toBe('rotate(45deg)');
    expect(markerElement.dataset.arrowRotation).toBe('45.00');
    wrapper.unmount();
  });

  it('applique le pitch de la pose interpolée et revient à zéro en vue 2D', async () => {
    const { wrapper, map } = await mountCanvas({
      routes: [route],
      navigationActive: true,
      navigationPosition: A,
      navigationHeading: 90,
      navigationSpeedMetersPerSecond: 0,
      navigationPitch: 38,
    });

    expect(map.jumpTo).toHaveBeenCalled();
    expect(map.jumpTo.mock.calls.at(-1)?.[0].pitch).toBe(38);
    expect(wrapper.find('.fr-map-canvas').attributes('data-map-pitch')).toBe('38');

    // La perspective suit la vitesse et rejoint progressivement le nouveau pitch.
    await wrapper.setProps({
      navigationSpeedMetersPerSecond: 20,
      navigationPitch: 58,
    });
    await nextTick();
    await vi.advanceTimersByTimeAsync(1200);
    expect(map.jumpTo.mock.calls.at(-1)?.[0].pitch).toBeCloseTo(58, 5);
    expect(wrapper.find('.fr-map-canvas').attributes('data-map-pitch')).toBe('58');

    // En vue 2D, le pitch redescend à zéro.
    await wrapper.setProps({ navigationPitch: 0 });
    await nextTick();
    await vi.advanceTimersByTimeAsync(1200);
    expect(map.jumpTo.mock.calls.at(-1)?.[0].pitch).toBe(0);
    expect(wrapper.find('.fr-map-canvas').attributes('data-map-pitch')).toBe('0');
    wrapper.unmount();
  });
});
