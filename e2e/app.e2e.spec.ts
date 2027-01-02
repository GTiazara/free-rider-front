import { resolve } from 'node:path';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { installMapAssetsCache } from './map-assets-cache';

const MUSIC_FIXTURES_DIR = resolve(process.cwd(), 'e2e/fixtures');
const MUSIC_BALADE = resolve(MUSIC_FIXTURES_DIR, 'balade.wav');
const MUSIC_TRAVERSEE = resolve(MUSIC_FIXTURES_DIR, 'traversee.wav');
const MUSIC_CORROMPU = resolve(MUSIC_FIXTURES_DIR, 'corrompu.wav');
const MUSIC_NOTES = resolve(MUSIC_FIXTURES_DIR, 'notes.txt');
const MUSIC_LONG = resolve(MUSIC_FIXTURES_DIR, 'long.wav');

test.beforeEach(async ({ page }) => {
  await installMapAssetsCache(page);
});

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

async function getRect(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  expect(box, 'élément visible avec une boundingBox').not.toBeNull();
  return {
    ...box!,
    right: box!.x + box!.width,
    bottom: box!.y + box!.height,
  };
}

function rectsOverlap(a: Rect, b: Rect, tolerance = 2): boolean {
  return !(
    a.right <= b.x + tolerance ||
    b.right <= a.x + tolerance ||
    a.bottom <= b.y + tolerance ||
    b.bottom <= a.y + tolerance
  );
}

function assertRectInsideViewport(page: Page, rect: Rect, label: string) {
  const vp = page.viewportSize()!;
  expect(rect.x, `${label} x >= 0`).toBeGreaterThanOrEqual(-1);
  expect(rect.y, `${label} y >= 0`).toBeGreaterThanOrEqual(-1);
  expect(rect.right, `${label} right <= viewport`).toBeLessThanOrEqual(vp.width + 1);
  expect(rect.bottom, `${label} bottom <= viewport`).toBeLessThanOrEqual(vp.height + 1);
}

async function assertInsideViewport(page: Page, locator: Locator, label: string) {
  assertRectInsideViewport(page, await getRect(locator), label);
}

async function assertNoHorizontalOverflow(page: Page, locator: Locator, label: string) {
  const vp = page.viewportSize()!;
  const rect = await getRect(locator);
  expect(rect.x, `${label} x >= 0`).toBeGreaterThanOrEqual(-1);
  expect(rect.right, `${label} right <= viewport`).toBeLessThanOrEqual(vp.width + 1);
  const internalOverflow = await locator.evaluate(el => el.scrollWidth - el.clientWidth);
  expect(internalOverflow, `${label} sans débordement interne`).toBeLessThanOrEqual(1);
}

interface MockStation {
  id: string;
  label: string;
  subtitle: string | null;
  lat: number;
  lon: number;
  type: string;
}

async function mockStationGeocoding(
  page: Page,
  results: MockStation[],
): Promise<URL[]> {
  const requests: URL[] = [];
  await page.route('**/api/geocoding/search**', route => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results }),
    });
  });
  return requests;
}

const LYON_POSITION = { lat: 45.764, lon: 4.8357 };

const EXPLORE_STATIONS: MockStation[] = [
  {
    id: 'photon:N:100',
    label: 'Station service du Parc',
    subtitle: 'Lyon, France',
    lat: 45.7642,
    lon: 4.8359,
    type: 'fuel',
  },
  {
    id: 'photon:N:200',
    label: 'Station service Total Access',
    subtitle: '10 Avenue Jean Jaurès, Lyon, France',
    lat: 45.7505,
    lon: 4.8505,
    type: 'house',
  },
  {
    id: 'photon:W:200',
    label: 'Station service Total Access',
    subtitle: '10 Avenue Jean Jaurès, Lyon, France',
    lat: 45.7505,
    lon: 4.8505,
    type: 'gas',
  },
  {
    id: 'photon:N:300',
    label: 'Boulangerie Martin',
    subtitle: 'Lyon, France',
    lat: 45.7641,
    lon: 4.8358,
    type: 'house',
  },
  {
    id: 'photon:N:400',
    label: 'Station service E. Leclerc',
    subtitle: 'Villefranche-sur-Saône, France',
    lat: 45.89,
    lon: 4.72,
    type: 'house',
  },
];

async function mockEmptyGeocoding(page: Page) {
  await page.route('**/api/geocoding/search**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results: [] }),
    }),
  );
}

async function mockGeocodingResults(page: Page) {
  await page.route('**/api/geocoding/search**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        results: [
          {
            id: 'photon:R:120965',
            label: 'Lyon',
            subtitle: 'Auvergne-Rhône-Alpes, France',
            lat: 45.75781,
            lon: 4.83201,
            type: 'city',
          },
          {
            id: 'photon:N:200',
            label: 'Place Bellecour',
            subtitle: '69002 Lyon, France',
            lat: 45.7575,
            lon: 4.8322,
            type: 'square',
          },
        ],
      }),
    }),
  );
}

interface MockCoords {
  lat: number;
  lon: number;
}

function bearingDegrees(a: MockCoords, b: MockCoords): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const dLon = toRadians(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((((Math.atan2(y, x) * 180) / Math.PI) % 360) + 360) % 360;
}

const DESTINATION_LYON: MockCoords = { lat: 45.75781, lon: 4.83201 };

function primaryMidpoint(from: MockCoords, to: MockCoords): MockCoords {
  return {
    lat: (from.lat + to.lat) / 2 + 0.004,
    lon: (from.lon + to.lon) / 2 - 0.004,
  };
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function haversineMeters(a: MockCoords, b: MockCoords): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function interpolate(a: MockCoords, b: MockCoords, t: number): MockCoords {
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lon: a.lon + (b.lon - a.lon) * t,
  };
}

function pointBefore(end: MockCoords, start: MockCoords, meters: number): MockCoords {
  const total = haversineMeters(start, end);
  return interpolate(start, end, Math.max(0, 1 - meters / total));
}

function pointAlongRoute(points: MockCoords[], distanceMeters: number): MockCoords {
  if (points.length === 0) throw new Error('itinéraire vide');
  if (points.length === 1 || distanceMeters <= 0) return { ...points[0] };
  let remaining = distanceMeters;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const segment = haversineMeters(start, end);
    if (remaining <= segment) {
      return interpolate(start, end, segment > 0 ? remaining / segment : 0);
    }
    remaining -= segment;
  }
  // Au-delà de la destination : prolonge le dernier segment (arrivée par dépassement).
  const end = points[points.length - 1];
  const start = points[points.length - 2];
  const lastSegment = haversineMeters(start, end);
  if (lastSegment <= 0) return { ...end };
  const factor = remaining / lastSegment;
  return {
    lat: end.lat + (end.lat - start.lat) * factor,
    lon: end.lon + (end.lon - start.lon) * factor,
  };
}

const MOCK_STREET_START = 'Conduisez vers le nord sur Rue de la République';
const MOCK_STREET_TURN = 'Tournez à droite dans Avenue Jean Jaurès';

function buildMockSteps(distanceMeters: number) {
  return [
    {
      index: 0,
      instruction: MOCK_STREET_START,
      verbalInstruction: MOCK_STREET_START,
      distanceMeters: Math.round(distanceMeters / 2),
      durationSeconds: 700,
      geometryIndex: 0,
      endGeometryIndex: 1,
      streetNames: ['Rue de la République'],
      maneuverType: 1,
      roundaboutExitCount: null,
      speedLimitKmh: 50,
      lanes: [],
    },
    {
      index: 1,
      instruction: MOCK_STREET_TURN,
      verbalInstruction: MOCK_STREET_TURN,
      distanceMeters: Math.round(distanceMeters / 2),
      durationSeconds: 700,
      geometryIndex: 1,
      endGeometryIndex: 2,
      streetNames: ['Avenue Jean Jaurès'],
      maneuverType: 10,
      roundaboutExitCount: null,
      speedLimitKmh: 90,
      lanes: [
        { directions: ['straight'], valid: true, active: false },
        { directions: ['right'], valid: true, active: true },
      ],
    },
    {
      index: 2,
      instruction: 'Vous êtes arrivé à destination',
      verbalInstruction: 'Vous êtes arrivé à destination',
      distanceMeters: 0,
      durationSeconds: 0,
      geometryIndex: 2,
      endGeometryIndex: 2,
      streetNames: [],
      maneuverType: 4,
      roundaboutExitCount: null,
      speedLimitKmh: null,
      lanes: [],
    },
  ];
}

function buildMockRoutes(profile: string, from: MockCoords, to: MockCoords) {
  const primaryMid = primaryMidpoint(from, to);
  const alternateMid = {
    lat: (from.lat + to.lat) / 2 - 0.003,
    lon: (from.lon + to.lon) / 2 + 0.006,
  };
  const alternateTwoMid = {
    lat: from.lat - 0.001,
    lon: from.lon + 0.001,
  };
  return [
    {
      id: 'primary',
      profile,
      distanceMeters: 17407,
      durationSeconds: 1565,
      geometry: [from, primaryMid, to],
      steps: buildMockSteps(17407),
    },
    {
      id: 'alternate-1',
      profile,
      distanceMeters: 10566,
      durationSeconds: 1430,
      geometry: [from, alternateMid, to],
      steps: buildMockSteps(10566),
    },
    {
      id: 'alternate-2',
      profile,
      distanceMeters: 12000,
      durationSeconds: 1500,
      geometry: [from, alternateTwoMid, to],
      steps: buildMockSteps(12000),
    },
  ];
}

function parseCoords(url: URL): MockCoords {
  return {
    lat: Number(url.searchParams.get('fromLat')),
    lon: Number(url.searchParams.get('fromLon')),
  };
}

interface GeoMockState {
  activeWatchers: number;
  watchOptions: PositionOptions[];
  cleared: number[];
  speech: string[];
  speechCancelled: number;
  wakeRequests: string[];
  wakeReleases: number;
  activeWakeLocks: number;
}

async function installNavigationMocks(
  page: Page,
  options: { initialPosition?: MockCoords } = {},
) {
  await page.addInitScript(
    (initial: MockCoords | null) => {
      const state = {
        nextWatchId: 1,
        watchers: new Map<number, { success: PositionCallback; error?: PositionErrorCallback }>(),
        watchOptions: [] as PositionOptions[],
        cleared: [] as number[],
        speech: [] as string[],
        speechCancelled: 0,
        wakeRequests: [] as string[],
        wakeReleases: 0,
        activeWakeLocks: 0,
      };
      (window as unknown as { __geoMock: typeof state }).__geoMock = state;

      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: {
          request: (type: string) => {
            state.wakeRequests.push(type);
            state.activeWakeLocks += 1;
            let released = false;
            const releaseListeners: Array<() => void> = [];
            return Promise.resolve({
              get released() {
                return released;
              },
              release: () => {
                if (released) return Promise.resolve();
                released = true;
                state.wakeReleases += 1;
                state.activeWakeLocks -= 1;
                for (const listener of releaseListeners) listener();
                return Promise.resolve();
              },
              addEventListener: (event: string, listener: () => void) => {
                if (event === 'release') releaseListeners.push(listener);
              },
            });
          },
        },
      });

      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            if (initial) {
              ok({
                coords: {
                  latitude: initial.lat,
                  longitude: initial.lon,
                  accuracy: 8,
                  heading: null,
                  speed: null,
                },
                timestamp: Date.now(),
              } as GeolocationPosition);
            }
          },
          watchPosition: (
            success: PositionCallback,
            error?: PositionErrorCallback,
            watchOptions?: PositionOptions,
          ) => {
            const id = state.nextWatchId++;
            state.watchers.set(id, { success, error });
            state.watchOptions.push(watchOptions ?? {});
            return id;
          },
          clearWatch: (id: number) => {
            state.cleared.push(id);
            state.watchers.delete(id);
          },
        },
      });

      (
        window as unknown as {
          __emitGeo: (sample: {
            lat: number;
            lon: number;
            heading?: number | null;
            speed?: number | null;
            accuracy?: number | null;
            speedAccuracy?: number | null;
            timestamp?: number;
          }) => void;
        }
      ).__emitGeo = sample => {
        const position = {
          coords: {
            latitude: sample.lat,
            longitude: sample.lon,
            accuracy: sample.accuracy ?? 6,
            heading: sample.heading ?? null,
            speed: sample.speed ?? null,
            speedAccuracy: sample.speedAccuracy ?? null,
          },
          timestamp: sample.timestamp ?? Date.now(),
        } as unknown as GeolocationPosition;
        for (const watcher of state.watchers.values()) watcher.success(position);
      };

      (
        window as unknown as {
          __emitGeoError: (code?: number, message?: string) => void;
        }
      ).__emitGeoError = (code = 1, message = 'User denied Geolocation') => {
        const error = { code, message } as GeolocationPositionError;
        for (const watcher of state.watchers.values()) watcher.error?.(error);
      };

      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          speak: (utterance: { text: string }) => {
            state.speech.push(utterance.text);
          },
          cancel: () => {
            state.speechCancelled += 1;
          },
          getVoices: () => [
            { lang: 'fr-FR', name: 'Voix test', default: true, localService: true, voiceURI: 'test' },
          ],
        },
      });
      class MockSpeechSynthesisUtterance {
        text: string;
        lang = '';
        rate = 1;
        volume = 1;
        voice: unknown = null;
        constructor(text: string) {
          this.text = text;
        }
      }
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        configurable: true,
        writable: true,
        value: MockSpeechSynthesisUtterance,
      });
    },
    options.initialPosition ?? null,
  );
}

async function readGeoMock(page: Page): Promise<GeoMockState> {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __geoMock: {
          watchers: Map<number, unknown>;
          watchOptions: PositionOptions[];
          cleared: number[];
          speech: string[];
          speechCancelled: number;
          wakeRequests: string[];
          wakeReleases: number;
          activeWakeLocks: number;
        };
      }
    ).__geoMock;
    return {
      activeWatchers: state.watchers.size,
      watchOptions: [...state.watchOptions],
      cleared: [...state.cleared],
      speech: [...state.speech],
      speechCancelled: state.speechCancelled,
      wakeRequests: [...state.wakeRequests],
      wakeReleases: state.wakeReleases,
      activeWakeLocks: state.activeWakeLocks,
    };
  });
}

async function emitGeo(
  page: Page,
  sample: {
    lat: number;
    lon: number;
    heading?: number | null;
    speed?: number | null;
    accuracy?: number | null;
    speedAccuracy?: number | null;
    timestamp?: number;
  },
) {
  await page.evaluate(value => {
    (
      window as unknown as {
        __emitGeo: (s: typeof value) => void;
      }
    ).__emitGeo(value);
  }, sample);
}

async function emitGeoError(page: Page, code = 1, message = 'User denied Geolocation') {
  await page.evaluate(
    payload => {
      (window as unknown as { __emitGeoError: (c: number, m: string) => void }).__emitGeoError(
        payload.code,
        payload.message,
      );
    },
    { code, message },
  );
}

const NAVIGATION_MARKER_RATIO = 0.68;

function angularDistance(a: number, b: number): number {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

async function readNavigationArrow(page: Page) {
  return page.evaluate(() => {
    const arrow = document.querySelector<HTMLElement>(
      '.fr-user-marker--navigating .fr-user-marker-arrow',
    );
    const marker = arrow?.closest<HTMLElement>('.fr-user-marker');
    const match = /rotate\(([^)]+)deg\)/.exec(arrow?.style.transform ?? '');
    const wrap = (value: number) => ((value % 360) + 360) % 360;
    const heading = Number(marker?.dataset.heading);
    const mapBearing = Number(marker?.dataset.mapBearing);
    const angle = match ? Number(match[1]) : Number.NaN;
    return {
      angle: wrap(angle),
      heading,
      mapBearing,
      relative: wrap(heading - mapBearing),
      arrowRotation: Number(marker?.dataset.arrowRotation),
    };
  });
}

async function expectNavigationHeadingUp(page: Page, expectedHeading: number, tolerance = 2) {
  await expect
    .poll(
      async () => {
        const arrow = await readNavigationArrow(page);
        return Math.max(
          angularDistance(arrow.heading, expectedHeading),
          angularDistance(arrow.mapBearing, expectedHeading),
          angularDistance(arrow.angle, 0),
          angularDistance(arrow.relative, 0),
        );
      },
      { timeout: 10_000 },
    )
    .toBeLessThan(tolerance);
}

async function openNavigationDial(page: Page) {
  const toggle = page.locator('.nav-dial-toggle');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-controls', 'nav-dial-details');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.nav-dial-panel')).toBeVisible();
}

async function stopNavigationFromDial(page: Page) {
  await openNavigationDial(page);
  const stopButton = page.locator('.nav-stop-btn');
  await expect(stopButton).toBeVisible();
  await stopButton.click();
}

async function navigationMarkerMetrics(page: Page) {
  const stage = await getRect(page.locator('.map-stage'));
  const marker = await getRect(page.locator('.fr-user-marker--navigating'));
  const centerX = marker.x + marker.width / 2;
  const centerY = marker.y + marker.height / 2;
  return {
    stage,
    marker,
    centerX,
    centerY,
    ratioY: (centerY - stage.y) / stage.height,
    horizontalOffset: Math.abs(centerX - (stage.x + stage.width / 2)),
  };
}

interface RoundShape {
  width: number;
  height: number;
  radius: string;
}

function expectRoundShape(shape: RoundShape | null, label: string) {
  expect(shape, `${label} présent`).not.toBeNull();
  expect(shape!.width, `${label} largeur = hauteur`).toBeCloseTo(shape!.height, 0);
  const radius = shape!.radius.trim();
  const radiusPx = Number.parseFloat(radius);
  const isRound =
    radius === '50%' ||
    (Number.isFinite(radiusPx) && radiusPx >= Math.min(shape!.width, shape!.height) / 2 - 0.5);
  expect(isRound, `${label} rond (border-radius ${radius})`).toBe(true);
}

async function assertSpeedClusterLayout(
  page: Page,
  cardRect: Rect,
  summaryRect: Rect,
  tabBarRect: Rect,
) {
  const cluster = page.locator('.nav-speed-cluster');
  await expect(cluster).toBeVisible();
  await assertInsideViewport(page, cluster, 'Cadrans vitesse et limitation');
  const clusterRect = await getRect(cluster);
  const stageRect = await getRect(page.locator('.map-stage'));

  // Les deux cadrans ronds sont regroupés en bas à gauche de la carte.
  expect(clusterRect.x - stageRect.x, 'cadrans collés au bord gauche').toBeLessThanOrEqual(24);
  expect(
    clusterRect.right,
    'cadrans dans la moitié gauche de la carte',
  ).toBeLessThanOrEqual(stageRect.x + stageRect.width / 2);
  expect(stageRect.bottom - clusterRect.bottom, 'cadrans proches du bas').toBeLessThanOrEqual(48);
  expect(stageRect.bottom - clusterRect.bottom, 'cadrans dans la carte').toBeGreaterThanOrEqual(0);
  expect(rectsOverlap(clusterRect, cardRect), 'cadrans et instruction séparés').toBe(false);
  expect(rectsOverlap(clusterRect, tabBarRect), 'cadrans et barre d’onglets séparés').toBe(false);
  expect(rectsOverlap(clusterRect, summaryRect), 'cadrans et HUD compact séparés').toBe(false);

  const shapes = await page.evaluate(() => {
    const read = (selector: string, pseudo?: string) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el, pseudo);
      return {
        width: rect.width,
        height: rect.height,
        radius: style.borderTopLeftRadius,
        background: style.backgroundImage,
      };
    };
    return {
      speed: read('.nav-speed'),
      speedRing: read('.nav-speed', '::before'),
      limit: read('.nav-speed-limit'),
    };
  });

  expectRoundShape(shapes.speed, 'cadran de vitesse');
  expect(shapes.speed!.width, 'cadran de vitesse lisible').toBeGreaterThanOrEqual(64);
  expect(shapes.speed!.background, 'cadran de vitesse moderne').toContain('gradient');
  expect(shapes.speedRing?.background, 'anneau de progression du cadran').toContain(
    'conic-gradient',
  );
  const hasLimit = (await page.locator('.nav-speed-limit').count()) > 0;
  if (hasLimit) {
    expectRoundShape(shapes.limit, 'cadran de limitation');
    expect(shapes.limit!.width, 'cadran de limitation lisible').toBeGreaterThanOrEqual(48);
  } else {
    expect(shapes.limit, 'aucun cadran de limitation sans limitation connue').toBeNull();
  }

  // Les contrôles MapLibre (échelle, attribution) restent visibles et ne
  // chevauchent ni les cadrans, ni le HUD, ni les notices.
  const scale = page.locator('.maplibregl-ctrl-scale');
  await expect(scale).toBeVisible();
  const scaleRect = await getRect(scale);
  expect(rectsOverlap(scaleRect, clusterRect), 'échelle et cadrans séparés').toBe(false);
  expect(rectsOverlap(scaleRect, summaryRect), 'échelle et HUD compact séparés').toBe(false);

  const attribution = page.locator('.maplibregl-ctrl-attrib');
  await expect(attribution).toBeVisible();
  const attributionRect = await getRect(attribution);
  expect(rectsOverlap(attributionRect, clusterRect), 'attribution et cadrans séparés').toBe(false);
  expect(
    rectsOverlap(attributionRect, summaryRect),
    'attribution et HUD compact séparés',
  ).toBe(false);
  expect(
    rectsOverlap(attributionRect, tabBarRect),
    'attribution et tab bar séparées',
  ).toBe(false);

  const notices = page.locator('.nav-notices');
  if (await notices.isVisible().catch(() => false)) {
    const noticeRect = await getRect(notices);
    expect(rectsOverlap(scaleRect, noticeRect), 'échelle et notices séparées').toBe(false);
    expect(
      rectsOverlap(attributionRect, noticeRect),
      'attribution et notices séparées',
    ).toBe(false);
  }

  return { clusterRect, stageRect };
}

async function assertNavigationLayout(page: Page, options: { dialOpen?: boolean } = {}) {
  const instructionCard = page.locator('.nav-card');
  const panel = page.locator('.nav-panel');
  const tabBar = page.locator('ion-tab-bar');
  await expect(instructionCard).toBeVisible();
  await expect(panel).toBeVisible();
  await assertInsideViewport(page, instructionCard, 'Carte d’instruction');
  await assertInsideViewport(page, panel, 'Panneau de navigation');
  await assertInsideViewport(page, tabBar, 'Barre d’onglets');

  const cardRect = await getRect(instructionCard);
  const panelRect = await getRect(panel);
  const tabBarRect = await getRect(tabBar);
  expect(rectsOverlap(cardRect, panelRect), 'instruction et panneau ne se chevauchent pas').toBe(false);
  expect(rectsOverlap(panelRect, tabBarRect), 'panneau et tab bar ne se chevauchent pas').toBe(false);

  const arrived = page.locator('.nav-arrived');
  const summary = page.locator('.nav-summary');
  await expect
    .poll(async () => (await arrived.count()) > 0 || (await summary.count()) > 0)
    .toBe(true);
  // En simulation, l'arrivée peut survenir pendant les vérifications : le HUD
  // compact est alors remplacé par le bandeau d'arrivée.
  const summaryBox = (await arrived.count()) === 0 ? await summary.boundingBox() : null;
  if (!summaryBox) {
    await expect(arrived).toBeVisible();
    await assertInsideViewport(page, arrived, 'Bandeau d’arrivée');
    expect(rectsOverlap(cardRect, await getRect(arrived)), 'arrivée et instruction séparées').toBe(false);
    await expect(page.locator('.nav-speed-cluster')).toHaveCount(0);
  } else {
    const summaryRect: Rect = {
      ...summaryBox,
      right: summaryBox.x + summaryBox.width,
      bottom: summaryBox.y + summaryBox.height,
    };
    assertRectInsideViewport(page, summaryRect, 'HUD compact de navigation');
    expect(summaryRect.height, 'HUD bas compact').toBeLessThanOrEqual(76);
    expect(
      rectsOverlap(cardRect, summaryRect),
      'instruction et HUD compact ne se chevauchent pas',
    ).toBe(false);
    expect(
      rectsOverlap(summaryRect, tabBarRect),
      'HUD compact et tab bar ne se chevauchent pas',
    ).toBe(false);

    const { clusterRect } = await assertSpeedClusterLayout(
      page,
      cardRect,
      summaryRect,
      tabBarRect,
    );

    const dial = page.locator('.nav-dial-panel');
    if (options.dialOpen) {
      await expect(dial).toBeVisible();
      await assertInsideViewport(page, dial, 'Speed-dial de navigation');
      const dialRect = await getRect(dial);
      expect(rectsOverlap(cardRect, dialRect), 'speed-dial et instruction séparés').toBe(false);
      expect(rectsOverlap(dialRect, tabBarRect), 'speed-dial et tab bar séparés').toBe(false);
      expect(
        rectsOverlap(dialRect, summaryRect),
        'speed-dial et HUD compact ne se chevauchent pas',
      ).toBe(false);
      expect(
        rectsOverlap(dialRect, clusterRect),
        'speed-dial et cadrans vitesse/limitation ne se chevauchent pas',
      ).toBe(false);
    } else {
      await expect(dial).toBeHidden();
    }
  }

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);
}

async function assertNavigationOverlaysHidden(page: Page) {
  await expect(page.locator('.top-hud')).toHaveCount(0);
  await expect(page.locator('.map-dock')).toHaveCount(0);
  await expect(page.locator('.place-anchor')).toHaveCount(0);
  await expect(page.locator('.route-planner')).toHaveCount(0);
  await expect(page.locator('.mobile-version')).toHaveCount(0);
  await expect(page.locator('.brand-version')).toHaveCount(0);
  await expect(page.locator('.loading-pill')).toHaveCount(0);
}

async function mockRoutingSuccess(page: Page): Promise<URL[]> {
  const requests: URL[] = [];
  await page.route('**/api/routing/route**', route => {
    const url = new URL(route.request().url());
    requests.push(url);
    const from = parseCoords(url);
    const to = {
      lat: Number(url.searchParams.get('toLat')),
      lon: Number(url.searchParams.get('toLon')),
    };
    const profile = url.searchParams.get('profile') ?? 'car';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ routes: buildMockRoutes(profile, from, to) }),
    });
  });
  return requests;
}

async function openRoutePlannerFromLyon(page: Page) {
  const input = page.locator('input[type="search"]');
  await input.fill('Lyon');
  await page.locator('.suggestion-item').first().click();
  const sheet = page.locator('.place-sheet');
  await expect(sheet).toBeVisible();
  await sheet.locator('.btn-primary').click();
  const planner = page.locator('.route-planner');
  await expect(planner).toBeVisible();
  await expect(page.locator('.place-sheet')).toHaveCount(0);
  return planner;
}

async function assertRouteOverlays(page: Page, testInfo: TestInfo) {
  const planner = page.locator('.route-planner');
  const searchCapsule = page.locator('.search-capsule');
  const dock = page.locator('.map-dock');
  const tabBar = page.locator('ion-tab-bar');
  const visibleVersion =
    testInfo.project.name === 'mobile' ? page.locator('.mobile-version') : page.locator('.brand-version');

  await assertInsideViewport(page, planner, 'Panneau itinéraire');
  await assertInsideViewport(page, searchCapsule, 'Barre de recherche');
  await assertInsideViewport(page, dock, 'Dock carte');
  await assertInsideViewport(page, tabBar, 'Barre d’onglets');
  await assertInsideViewport(page, visibleVersion, 'Version de l’application');

  const plannerRect = await getRect(planner);
  const searchRect = await getRect(searchCapsule);
  const dockRect = await getRect(dock);
  const tabBarRect = await getRect(tabBar);
  const versionRect = await getRect(visibleVersion);

  expect(rectsOverlap(plannerRect, searchRect), 'panneau et recherche ne se chevauchent pas').toBe(false);
  expect(rectsOverlap(plannerRect, dockRect), 'panneau et dock ne se chevauchent pas').toBe(false);
  expect(rectsOverlap(plannerRect, tabBarRect), 'panneau et tab bar ne se chevauchent pas').toBe(false);
  expect(rectsOverlap(plannerRect, versionRect), 'panneau et version ne se chevauchent pas').toBe(false);
  expect(rectsOverlap(versionRect, dockRect), 'version et dock ne se chevauchent pas').toBe(false);
}

test.describe('LogPoseMap 0.3.1 — Non-régression E2E & affichage', () => {
  test('ouvre la carte, affiche les 5 onglets et garde les contrôles sans chevauchement', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page).toHaveURL(/\/tabs\/carte$/);

    const iconLink = page.locator('link[rel="icon"][type="image/svg+xml"]');
    await expect(iconLink).toHaveAttribute('href', '/icons/logposemap-icon.svg');
    const iconResponse = await page.request.get('/icons/logposemap-icon.svg');
    expect(iconResponse.ok(), 'icône Log Pose servie').toBe(true);
    expect(iconResponse.headers()['content-type']).toContain('image/svg+xml');

    const mapCanvas = page.locator('.fr-map-canvas');
    const searchInput = page.locator('input[type="search"]');
    const dock = page.locator('.map-dock');
    const tabBar = page.locator('ion-tab-bar');
    const desktopVersion = page.locator('.brand-version');
    const mobileVersion = page.locator('.mobile-version');
    const visibleVersion = testInfo.project.name === 'mobile' ? mobileVersion : desktopVersion;
    const hiddenVersion = testInfo.project.name === 'mobile' ? desktopVersion : mobileVersion;

    await expect(mapCanvas).toBeVisible();
    await expect(searchInput).toBeVisible();
    await expect(dock).toBeVisible();
    await expect(tabBar).toBeVisible();
    await expect(visibleVersion).toBeVisible();
    await expect(visibleVersion).toContainText('v0.7.0');
    await expect(visibleVersion).toHaveAttribute('title', 'Version 0.7.0');
    await expect(hiddenVersion).toBeHidden();
    await assertInsideViewport(page, visibleVersion, 'Version de l’application');

    // Laisse MapLibre rendre les tuiles si accessibles
    await page.waitForTimeout(2500);

    // Vérifie que le canvas WebGL remplit toute la zone de carte (évite un canvas tronqué)
    const stageRect = await getRect(page.locator('.map-stage'));
    const glCanvasRect = await getRect(page.locator('canvas.maplibregl-canvas'));
    expect(glCanvasRect.width, 'largeur canvas == map-stage').toBeGreaterThanOrEqual(stageRect.width - 2);
    expect(glCanvasRect.height, 'hauteur canvas == map-stage').toBeGreaterThanOrEqual(stageRect.height - 2);

    // Vérifie absence de débordement horizontal
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);

    // Vérifie les 5 onglets dans le viewport et sans troncature
    const tabLabels = ['Carte', 'Explorer', 'Communauté', 'Trajets', 'Profil'];
    const tabRects: Rect[] = [];
    for (const label of tabLabels) {
      const btn = page.locator('ion-tab-button', { hasText: label });
      await expect(btn).toBeVisible();
      await assertInsideViewport(page, btn, `Onglet ${label}`);
      tabRects.push(await getRect(btn));
    }
    for (let i = 0; i < tabRects.length - 1; i++) {
      expect(rectsOverlap(tabRects[i], tabRects[i + 1], 4), `onglets ${i} et ${i + 1} ne se chevauchent pas`).toBe(false);
    }

    // Vérifie les contrôles de la carte
    const searchRect = await getRect(page.locator('.search-capsule'));
    const dockRect = await getRect(dock);
    const tabBarRect = await getRect(tabBar);
    const versionRect = await getRect(visibleVersion);
    await assertInsideViewport(page, page.locator('.search-capsule'), 'Barre de recherche');
    await assertInsideViewport(page, dock, 'Dock carte');
    await assertInsideViewport(page, tabBar, 'Barre d’onglets');

    expect(rectsOverlap(searchRect, dockRect), 'recherche et dock ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(dockRect, tabBarRect), 'dock et tab bar ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(searchRect, tabBarRect), 'recherche et tab bar ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(versionRect, searchRect), 'version et recherche ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(versionRect, dockRect), 'version et dock ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(versionRect, tabBarRect), 'version et tab bar ne se chevauchent pas').toBe(false);

    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-map.png` });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('navigue entre les 5 onglets et revient sur la carte sans perdre la zone visualisée', async ({ page }, testInfo) => {
    await page.goto('/tabs/carte');
    await expect(page.locator('.fr-map-canvas')).toBeVisible();

    const scale = page.locator('.maplibregl-ctrl-scale');
    await expect(scale).not.toHaveText('');
    const initialScale = (await scale.textContent())?.trim();
    await page.locator('button[aria-label="Zoomer"]').click();
    await expect
      .poll(async () => (await scale.textContent())?.trim(), { timeout: 5000 })
      .not.toBe(initialScale);
    const zoomedScale = (await scale.textContent())?.trim();

    await page.locator('ion-tab-button', { hasText: 'Explorer' }).click();
    await expect(page).toHaveURL(/\/tabs\/explorer$/);
    await expect(page.getByRole('heading', { name: 'Explorer les lieux' })).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore.png` });

    await page.locator('ion-tab-button', { hasText: 'Communauté' }).click();
    await expect(page.getByRole('heading', { name: 'Communauté & alertes' })).toBeVisible();

    await page.locator('ion-tab-button', { hasText: 'Trajets' }).click();
    await expect(page.getByRole('heading', { name: 'Trajets & balades' })).toBeVisible();

    await page.locator('ion-tab-button', { hasText: 'Profil' }).click();
    await expect(page.getByRole('heading', { name: 'Profil & sécurité' })).toBeVisible();

    await page.locator('ion-tab-button', { hasText: 'Carte' }).click();
    await expect(page).toHaveURL(/\/tabs\/carte$/);
    await expect(page.locator('.fr-map-canvas')).toBeVisible();
    await expect(scale).toHaveText(zoomedScale ?? '');
  });

  test('recherche une adresse, affiche la liste et la fiche lieu sans chevauchement bloquant', async ({ page }, testInfo) => {
    await mockGeocodingResults(page);
    await page.goto('/tabs/carte');

    const input = page.locator('input[type="search"]');
    await input.fill('Lyon');

    const dropdown = page.locator('.search-dropdown');
    await expect(dropdown).toBeVisible();
    await expect(page.locator('.suggestion-item').first()).toContainText('Lyon');
    await assertInsideViewport(page, dropdown, 'Liste de suggestions');

    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-search.png` });

    await page.locator('.suggestion-item').first().click();

    const sheet = page.locator('.place-sheet');
    await expect(page.locator('.fr-destination-marker')).toBeVisible();
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Lyon');
    await expect(sheet).toContainText('45.75781, 4.83201');
    await page.waitForTimeout(250);
    await assertInsideViewport(page, sheet, 'Fiche lieu');

    const sheetRect = await getRect(sheet);
    const tabBarRect = await getRect(page.locator('ion-tab-bar'));
    const dockRect = await getRect(page.locator('.map-dock'));
    const visibleVersion = testInfo.project.name === 'mobile' ? page.locator('.mobile-version') : page.locator('.brand-version');
    const versionRect = await getRect(visibleVersion);

    expect(rectsOverlap(sheetRect, tabBarRect), 'fiche lieu et tab bar ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(sheetRect, dockRect), 'fiche lieu et dock ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(versionRect, sheetRect), 'version et fiche lieu ne se chevauchent pas').toBe(false);
    expect(rectsOverlap(versionRect, dockRect), 'version et dock ne se chevauchent pas').toBe(false);

    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-place.png` });

    await page.locator('button[aria-label="Fermer la fiche du lieu"]').click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('.fr-destination-marker')).toHaveCount(0);
  });

  test('exécute une vraie recherche de bout en bout via nginx -> NestJS -> Photon', async ({ page }) => {
    await page.goto('/tabs/carte');
    const input = page.locator('input[type="search"]');
    await input.fill('Lyon');

    await expect(page.locator('.suggestion-item').first()).toContainText('Lyon');
    await expect(page.locator('.search-dropdown')).toBeVisible();
  });

  test('gère l’absence de résultat et une erreur API avec bouton Réessayer', async ({ page }) => {
    await mockEmptyGeocoding(page);
    await page.goto('/tabs/carte');

    const input = page.locator('input[type="search"]');
    await input.fill('zzzzzz');
    await expect(page.locator('.search-dropdown')).toContainText('Aucun lieu trouvé');

    await page.unroute('**/api/geocoding/search**');
    let attempts = 0;
    await page.route('**/api/geocoding/search**', route => {
      attempts += 1;
      if (attempts === 1) {
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 502, message: 'Indisponible' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: [
            { id: 'p1', label: 'Paris', subtitle: 'France', lat: 48.8566, lon: 2.3522, type: 'city' },
          ],
        }),
      });
    });

    await input.fill('Paris');
    await expect(page.locator('.dropdown-error')).toBeVisible();
    await page.locator('.dropdown-error button', { hasText: 'Réessayer' }).click();
    await expect(page.locator('.suggestion-item').first()).toContainText('Paris');
  });

  test('gère le refus GPS sans bloquer la carte ni la recherche', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: PositionCallback, err: PositionErrorCallback) => {
            err({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
          },
        },
      });
    });

    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();

    await expect(page.locator('.fr-notice-warn')).toContainText('Autorisation de localisation refusée');
    await assertInsideViewport(page, page.locator('.fr-notice-warn'), 'Bandeau GPS');
    await expect(page.locator('input[type="search"]')).toBeEnabled();
    await page.locator('.fr-notice-warn button[aria-label="Fermer"]').click();
    await expect(page.locator('.fr-notice-warn')).toBeHidden();
  });

  test('localise l’utilisateur, affiche son marqueur et recentre la carte', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            ok({
              coords: { latitude: 48.8566, longitude: 2.3522, accuracy: 12 },
            } as GeolocationPosition);
          },
        },
      });
    });

    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();

    const userMarker = page.locator('.fr-user-marker');
    await expect(userMarker).toBeVisible();
    await expect(userMarker).toHaveAttribute('aria-label', 'GPS actif');
    await expect(page.locator('button[aria-label="Me localiser"]')).toHaveClass(/active/);
    await expect(page.locator('.fr-notice-warn')).toHaveCount(0);

    await expect
      .poll(
        async () => {
          const marker = await getRect(userMarker);
          const stage = await getRect(page.locator('.map-stage'));
          const dx = marker.x + marker.width / 2 - (stage.x + stage.width / 2);
          const dy = marker.y + marker.height / 2 - (stage.y + stage.height / 2);
          return Math.max(Math.abs(dx), Math.abs(dy));
        },
        { timeout: 5000 },
      )
      .toBeLessThan(50);
  });

  test('affiche le bandeau hors ligne puis le retire au retour du réseau', async ({ page }) => {
    await page.goto('/tabs/carte');

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });

    const offlineBanner = page.locator('.fr-alert', { hasText: 'Connexion réseau interrompue' });
    await expect(offlineBanner).toBeVisible();
    await assertInsideViewport(page, offlineBanner, 'Bandeau hors ligne');
    await expect(page.locator('input[type="search"]')).toBeEnabled();
    await expect(page.locator('button[aria-label="Zoomer"]')).toBeEnabled();

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    });

    await expect(offlineBanner).toBeHidden();
  });

  test('signale l’indisponibilité des tuiles et permet de recharger la carte', async ({ page }) => {
    await page.route('https://tiles.openfreemap.org/**', route => route.abort());
    await page.goto('/tabs/carte');

    const tilesBanner = page.locator('.fr-alert', { hasText: 'La carte est momentanément indisponible' });
    await expect(tilesBanner).toBeVisible({ timeout: 15_000 });
    await assertInsideViewport(page, tilesBanner, 'Bandeau tuiles');
    await expect(page.locator('input[type="search"]')).toBeEnabled();

    await page.unroute('https://tiles.openfreemap.org/**');
    await tilesBanner.locator('button', { hasText: 'Recharger la carte' }).click();
    await expect(tilesBanner).toBeHidden({ timeout: 20_000 });
    await expect(page.locator('.fr-map-canvas')).toBeVisible();
  });

  test('calcule un itinéraire depuis la fiche lieu, affiche les alternatives et gère sélection, profil et fermeture', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await expect(planner).toContainText('Lyon');
    await expect(planner).toContainText('Déplacez la carte pour choisir votre point de départ');
    await expect(planner.locator('.route-origin-btn')).toHaveCount(1);
    await expect(planner.locator('.route-origin-btn')).toContainText('Partir d’ici');
    await expect(planner.locator('.route-origin-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(planner.locator('.route-profile-btn')).toHaveCount(4);
    expect(requests, 'aucun calcul automatique sans GPS').toHaveLength(0);

    // Laisse le recentrage sur la destination se terminer, puis déplace la carte pour définir le départ.
    await page.waitForTimeout(900);
    const stage = await getRect(page.locator('.map-stage'));
    const dragStartX = stage.x + 90;
    const dragStartY = stage.y + stage.height * 0.28;
    await page.mouse.move(dragStartX, dragStartY);
    await page.mouse.down();
    await page.mouse.move(dragStartX + 150, dragStartY + 100, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(1200);

    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    const firstRequest = requests[0];
    expect(firstRequest.pathname).toBe('/api/routing/route');
    const from = parseCoords(firstRequest);
    expect(from.lat, 'départ depuis le centre courant de la carte déplacée').not.toBeCloseTo(45.75781, 4);
    expect(from.lon).not.toBeCloseTo(4.83201, 4);
    expect(from.lat).toBeGreaterThan(45.7);
    expect(from.lat).toBeLessThan(45.85);
    expect(from.lon).toBeGreaterThan(4.7);
    expect(from.lon).toBeLessThan(4.95);
    expect(firstRequest.searchParams.get('toLat')).toBe('45.75781');
    expect(firstRequest.searchParams.get('toLon')).toBe('4.83201');
    expect(firstRequest.searchParams.get('profile')).toBe('car');
    expect(firstRequest.searchParams.get('alternatives')).toBe('2');
    expect(firstRequest.searchParams.get('avoidHighways')).toBe('false');
    expect(firstRequest.searchParams.get('avoidTolls')).toBe('false');
    expect(firstRequest.searchParams.get('avoidFerries')).toBe('false');
    expect(firstRequest.searchParams.get('traffic')).toBe('false');

    const options = planner.locator('.route-option');
    await expect(options).toHaveCount(3);
    await expect(options.nth(0)).toContainText('Itinéraire principal');
    await expect(options.nth(0)).toContainText('17,4 km');
    await expect(options.nth(0)).toContainText('26 min');
    await expect(options.nth(0)).toContainText(/Arrivée prévue à \d{2}:\d{2}/);
    await expect(options.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(options.nth(1)).toContainText('Alternative 1');
    await expect(options.nth(1)).toContainText('10,6 km');
    await expect(options.nth(1)).toContainText('24 min');
    await expect(options.nth(1)).toHaveAttribute('aria-pressed', 'false');
    await expect(options.nth(2)).toContainText('12 km');

    await expect(page.locator('.fr-route-origin-marker')).toBeVisible();
    const destinationMarker = page.locator('.fr-destination-marker');
    await expect(destinationMarker).toBeVisible();

    // Laisse le cadrage automatique (fitBounds) se terminer avant de contrôler les overlays.
    await page.waitForTimeout(1000);
    await assertRouteOverlays(page, testInfo);
    const plannerRect = await getRect(planner);
    for (const [marker, label] of [
      [page.locator('.fr-route-origin-marker'), 'Marqueur de départ'],
      [destinationMarker, 'Marqueur de destination'],
    ] as const) {
      await assertInsideViewport(page, marker, label);
      const markerRect = await getRect(marker);
      expect(rectsOverlap(markerRect, plannerRect), `${label} au-dessus du panneau`).toBe(false);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-options.png` });

    await options.nth(1).click();
    await expect(options.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(options.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await expect(options.nth(1)).toHaveClass(/selected/);
    await expect(page.locator('.fr-route-origin-marker')).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-selected.png` });

    await planner.locator('.route-profile-btn', { hasText: 'Vélo' }).click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1].searchParams.get('profile')).toBe('bicycle');
    await expect(planner.locator('.route-profile-badge')).toHaveText('Vélo');
    await expect(options).toHaveCount(3);
    await expect(options.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(planner.locator('.route-profile-btn', { hasText: 'Vélo' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.locator('button[aria-label="Fermer le calcul d’itinéraire"]').click();
    await expect(page.locator('.route-planner')).toHaveCount(0);
    await expect(page.locator('.place-sheet')).toBeVisible();
    await expect(page.locator('.fr-route-origin-marker')).toHaveCount(0);
    await expect(page.locator('.fr-destination-marker')).toBeVisible();
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('configure les options d’évitement, recalcule automatiquement et les filtre selon le profil', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    const avoidButtons = planner.locator('.route-avoid-btn');
    await expect(avoidButtons).toHaveCount(3);
    await expect(avoidButtons.nth(0)).toHaveText('Autoroutes');
    await expect(avoidButtons.nth(0)).toHaveAttribute('aria-label', 'Éviter les autoroutes');
    await expect(avoidButtons.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await expect(avoidButtons.nth(1)).toHaveText('Péages');
    await expect(avoidButtons.nth(1)).toHaveAttribute('aria-label', 'Éviter les péages');
    await expect(avoidButtons.nth(2)).toHaveText('Bacs');
    await expect(avoidButtons.nth(2)).toHaveAttribute('aria-label', 'Éviter les bacs');
    const trafficButton = planner.locator('.route-traffic-btn');
    await expect(trafficButton).toHaveCount(1);
    await expect(trafficButton).toContainText('Trafic en direct');
    await expect(trafficButton).toHaveAttribute('aria-label', 'Prendre en compte le trafic en temps réel');
    await expect(trafficButton).toHaveAttribute('aria-pressed', 'false');
    expect(requests, 'aucun calcul avant « Partir d’ici »').toHaveLength(0);

    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('avoidHighways')).toBe('false');
    expect(requests[0].searchParams.get('avoidTolls')).toBe('false');
    expect(requests[0].searchParams.get('avoidFerries')).toBe('false');
    expect(requests[0].searchParams.get('traffic')).toBe('false');
    await expect(planner.locator('.route-option')).toHaveCount(3);

    await planner.locator('.route-avoid-btn[data-avoid="avoidHighways"]').click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1].searchParams.get('avoidHighways')).toBe('true');
    expect(requests[1].searchParams.get('avoidTolls')).toBe('false');
    expect(requests[1].searchParams.get('avoidFerries')).toBe('false');
    await expect(
      planner.locator('.route-avoid-btn[data-avoid="avoidHighways"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(planner.locator('.route-option')).toHaveCount(3);

    await planner.locator('.route-avoid-btn[data-avoid="avoidTolls"]').click();
    await expect.poll(() => requests.length).toBe(3);
    await planner.locator('.route-avoid-btn[data-avoid="avoidFerries"]').click();
    await expect.poll(() => requests.length).toBe(4);
    expect(requests[3].searchParams.get('avoidHighways')).toBe('true');
    expect(requests[3].searchParams.get('avoidTolls')).toBe('true');
    expect(requests[3].searchParams.get('avoidFerries')).toBe('true');
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await page.waitForTimeout(800);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-avoid.png` });

    await planner.locator('.route-profile-btn', { hasText: 'Vélo' }).click();
    await expect.poll(() => requests.length).toBe(5);
    expect(requests[4].searchParams.get('profile')).toBe('bicycle');
    expect(requests[4].searchParams.get('avoidHighways')).toBe('false');
    expect(requests[4].searchParams.get('avoidTolls')).toBe('false');
    expect(requests[4].searchParams.get('avoidFerries')).toBe('true');
    expect(requests[4].searchParams.get('traffic')).toBe('false');
    await expect(trafficButton).toHaveCount(0);
    await expect(avoidButtons).toHaveCount(1);
    await expect(avoidButtons.nth(0)).toHaveText('Bacs');
    await expect(avoidButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await page.waitForTimeout(800);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-route-avoid-bicycle.png`,
    });

    await planner.locator('.route-profile-btn', { hasText: 'Piéton' }).click();
    await expect.poll(() => requests.length).toBe(6);
    expect(requests[5].searchParams.get('profile')).toBe('pedestrian');
    expect(requests[5].searchParams.get('avoidHighways')).toBe('false');
    expect(requests[5].searchParams.get('avoidTolls')).toBe('false');
    expect(requests[5].searchParams.get('avoidFerries')).toBe('true');
    expect(requests[5].searchParams.get('traffic')).toBe('false');
    await expect(trafficButton).toHaveCount(0);
    await expect(avoidButtons).toHaveCount(1);
    await expect(avoidButtons.nth(0)).toHaveText('Bacs');

    await planner.locator('.route-profile-btn', { hasText: 'Voiture' }).click();
    await expect.poll(() => requests.length).toBe(7);
    expect(requests[6].searchParams.get('profile')).toBe('car');
    expect(requests[6].searchParams.get('avoidHighways')).toBe('true');
    expect(requests[6].searchParams.get('avoidTolls')).toBe('true');
    expect(requests[6].searchParams.get('avoidFerries')).toBe('true');
    expect(requests[6].searchParams.get('traffic')).toBe('false');
    await expect(trafficButton).toHaveCount(1);
    await expect(trafficButton).toHaveAttribute('aria-pressed', 'false');
    await expect(avoidButtons).toHaveCount(3);
    await expect(avoidButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(avoidButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(avoidButtons.nth(2)).toHaveAttribute('aria-pressed', 'true');

    await planner.locator('.route-profile-btn', { hasText: 'Moto' }).click();
    await expect.poll(() => requests.length).toBe(8);
    expect(requests[7].searchParams.get('profile')).toBe('motorcycle');
    expect(requests[7].searchParams.get('avoidHighways')).toBe('true');
    expect(requests[7].searchParams.get('avoidTolls')).toBe('true');
    expect(requests[7].searchParams.get('avoidFerries')).toBe('true');
    expect(requests[7].searchParams.get('traffic')).toBe('false');
    await expect(trafficButton).toHaveCount(1);
    await expect(avoidButtons).toHaveCount(3);
    await expect(avoidButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('avec GPS, calcule immédiatement depuis « Ma position » puis bascule vers « Partir d’ici »', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            ok({
              coords: { latitude: 48.8566, longitude: 2.3522, accuracy: 12 },
            } as GeolocationPosition);
          },
        },
      });
    });

    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const input = page.locator('input[type="search"]');
    await input.fill('Lyon');
    await page.locator('.suggestion-item').first().click();
    const sheet = page.locator('.place-sheet');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(1000);

    await sheet.locator('.btn-primary').click();
    const planner = page.locator('.route-planner');
    await expect(planner).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('fromLat')).toBe('48.8566');
    expect(requests[0].searchParams.get('fromLon')).toBe('2.3522');
    expect(requests[0].searchParams.get('toLat')).toBe('45.75781');

    const originButtons = planner.locator('.route-origin-btn');
    await expect(originButtons).toHaveCount(2);
    await expect(originButtons.nth(0)).toContainText('Ma position');
    await expect(originButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(originButtons.nth(1)).toHaveText('Partir d’ici');
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await expect(page.locator('.fr-route-origin-marker')).toHaveCount(0);
    await expect(page.locator('.fr-user-marker')).toBeVisible();
    // Attendre que le cadrage Paris → Lyon soit terminé (échelle ≥ 20 km) avant de lire le centre courant.
    await expect
      .poll(
        async () => {
          const text = (await page.locator('.maplibregl-ctrl-scale').textContent()) ?? '';
          const match = /([\d\s]+)\s*km/.exec(text);
          return match ? Number(match[1].replace(/\s/g, '')) : 0;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThanOrEqual(20);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-gps-user.png` });

    await originButtons.nth(1).click();
    await expect.poll(() => requests.length).toBe(2);
    const centerFrom = parseCoords(requests[1]);
    // Après le cadrage de l’itinéraire Paris → Lyon au-dessus du panneau, le centre visible
    // de la carte se situe au sud de la destination : on vérifie seulement qu’il ne s’agit
    // plus de la position GPS et qu’il reste dans la zone cohérente de l’itinéraire.
    expect(centerFrom.lat, 'départ depuis le centre courant de la carte').not.toBeCloseTo(48.8566, 2);
    expect(centerFrom.lat).not.toBeCloseTo(45.75781, 1);
    // Le panneau plus haut décale le centre visible vers le sud ; on borne largement autour du trajet Paris → Lyon.
    expect(centerFrom.lat).toBeGreaterThan(38);
    expect(centerFrom.lat).toBeLessThan(51);
    expect(centerFrom.lon).toBeGreaterThan(-10);
    expect(centerFrom.lon).toBeLessThan(15);
    await expect(originButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(originButtons.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.fr-route-origin-marker')).toBeVisible();
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-gps-center.png` });
  });

  test('gère chargement, erreur 502, absence d’itinéraire 422 puis succès avec Réessayer', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await mockGeocodingResults(page);
    let attempt = 0;
    await page.route('**/api/routing/route**', async route => {
      attempt += 1;
      if (attempt === 1) {
        // Délai suffisant pour observer l'état de chargement même sous charge
        // (plusieurs workers Playwright).
        await new Promise(resolve => setTimeout(resolve, 2000));
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 502, message: 'Indisponible' }),
        });
      }
      if (attempt === 2) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 422, message: 'Aucun itinéraire' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          routes: buildMockRoutes(
            'car',
            { lat: 45.764, lon: 4.8357 },
            { lat: 45.75781, lon: 4.83201 },
          ).slice(0, 1),
        }),
      });
    });
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();

    const loading = planner.locator('.route-loading');
    await expect(loading).toBeVisible();
    await expect(loading).toContainText('Calcul des itinéraires');
    await expect(page.locator('button[aria-label="Zoomer"]')).toBeEnabled();
    await expect(page.locator('button[aria-label="Me localiser"]')).toBeEnabled();

    const alert = planner.locator('[role="alert"]');
    await expect(alert).toBeVisible({ timeout: 5000 });
    await expect(alert).toContainText(
      'Le service de calcul d’itinéraires est temporairement indisponible.',
    );
    await assertInsideViewport(page, planner, 'Panneau erreur itinéraire');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-error.png` });

    await planner.locator('.route-retry').click();
    await expect(planner.locator('.route-feedback')).toContainText(
      'Aucun itinéraire n’a pu être calculé',
    );
    await expect(planner.locator('[role="alert"]')).toHaveCount(0);
    await expect(planner.locator('.route-retry')).toBeVisible();
    await expect(planner.locator('.route-option')).toHaveCount(0);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-empty.png` });

    await planner.locator('.route-retry').click();
    await expect(planner.locator('.route-option')).toHaveCount(1);
    await expect(planner.locator('.route-feedback')).toHaveCount(0);
    await expect(planner.locator('.route-option')).toContainText('Itinéraire principal');
    expect(attempt).toBe(3);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('active le trafic, démarre la navigation et recalcule hors itinéraire avec les paramètres courants', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    const trafficButton = planner.locator('.route-traffic-btn');
    await expect(trafficButton).toBeVisible();
    await expect(trafficButton).toContainText('Trafic en direct');
    await expect(trafficButton).toHaveAttribute(
      'aria-label',
      'Prendre en compte le trafic en temps réel',
    );
    await expect(trafficButton).toHaveAttribute('aria-pressed', 'false');

    // Origine « Ma position » : le calcul automatique part de la position GPS.
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('traffic')).toBe('false');
    expect(requests[0].searchParams.get('fromLat')).toBe('45.764');
    expect(requests[0].searchParams.get('fromLon')).toBe('4.842');

    // Recliquer l’origine déjà sélectionnée (« Ma position ») est servi par le
    // cache TTL sans nouvelle requête réseau (comportement 0.3.2).
    await planner.locator('.route-origin-btn').first().click();
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await page.waitForTimeout(300);
    expect(requests, 'cache hit sur la même origine').toHaveLength(1);

    await trafficButton.click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1].searchParams.get('traffic')).toBe('true');
    expect(requests[1].searchParams.get('profile')).toBe('car');
    await expect(trafficButton).toHaveAttribute('aria-pressed', 'true');
    await expect(trafficButton).toHaveClass(/active/);
    const startButton = planner.locator('.route-start-btn');
    await expect(startButton).toBeVisible();
    await startButton.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-route-traffic.png` });

    await startButton.click();
    await assertNavigationOverlaysHidden(page);
    await assertNavigationLayout(page);
    await expect(page.locator('.nav-waiting')).toContainText('Recherche du signal GPS…');
    await expect(page.locator('.nav-waiting-gps')).toContainText('Recherche du signal GPS…');

    const from = parseCoords(requests[1]);
    const to = {
      lat: Number(requests[1].searchParams.get('toLat')),
      lon: Number(requests[1].searchParams.get('toLon')),
    };
    expect(to).toEqual(DESTINATION_LYON);

    const geoBase = Date.now();
    await emitGeo(page, {
      lat: from.lat,
      lon: from.lon,
      heading: 30,
      speed: 10,
      timestamp: geoBase,
    });
    await expect(page.locator('.nav-speed')).toContainText('36 km/h');
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-lanes .nav-lane')).toHaveCount(2);
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await expectNavigationHeadingUp(page, 30);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-navigation.png` });

    // Sortie d’itinéraire : un relevé isolé à ~450 m est d'abord écarté par le
    // filtre robuste ; deux relevés cohérents confirment le repositionnement,
    // puis le relevé suivant hors corridor déclenche le recalcul.
    const far = { lat: from.lat + 0.003, lon: from.lon - 0.004 };
    await emitGeo(page, { ...far, heading: 30, speed: 10, timestamp: geoBase + 2000 });
    expect(requests).toHaveLength(2);
    await emitGeo(page, { ...far, heading: 30, speed: 10, timestamp: geoBase + 3000 });
    expect(requests).toHaveLength(2);
    await emitGeo(page, {
      ...far,
      lat: far.lat + 0.0002,
      heading: 30,
      speed: 10,
      timestamp: geoBase + 4000,
    });
    await expect.poll(() => requests.length).toBe(3);
    const reroute = requests[2];
    expect(Number(reroute.searchParams.get('fromLat'))).toBeCloseTo(far.lat + 0.0002, 3);
    expect(Number(reroute.searchParams.get('fromLon'))).toBeCloseTo(far.lon, 3);
    expect(reroute.searchParams.get('toLat')).toBe('45.75781');
    expect(reroute.searchParams.get('toLon')).toBe('4.83201');
    expect(reroute.searchParams.get('profile')).toBe('car');
    expect(reroute.searchParams.get('alternatives')).toBe('0');
    expect(reroute.searchParams.get('avoidHighways')).toBe('false');
    expect(reroute.searchParams.get('avoidTolls')).toBe('false');
    expect(reroute.searchParams.get('avoidFerries')).toBe('false');
    expect(reroute.searchParams.get('traffic')).toBe('true');

    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    await expect(page.locator('.nav-reroute-error')).toHaveCount(0);
    const afterReroute = await readGeoMock(page);
    expect(afterReroute.speech.at(-1)).toContain('Itinéraire recalculé.');
    expect(afterReroute.speech.at(-1)).toContain(MOCK_STREET_START);

    // Sur le nouvel itinéraire, la progression repart de zéro et affiche de nouveau les voies.
    await emitGeo(page, {
      lat: far.lat + 0.0002,
      lon: far.lon,
      heading: 120,
      speed: 12.5,
      timestamp: geoBase + 5000,
    });
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-lanes .nav-lane')).toHaveCount(2);
    await expect(page.locator('.nav-speed')).toContainText(/4[4-6] km\/h/);
    await expectNavigationHeadingUp(page, 120);
    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-reroute.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('recalcule en temps réel après un demi-tour ou un sens inverse sur l’itinéraire', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const to = DESTINATION_LYON;
    const mid = primaryMidpoint(from, to);
    const routeHeading = bearingDegrees(from, mid);
    const wrongWayHeading = (routeHeading + 180) % 360;

    // Cap aligné sur la direction de l'itinéraire : aucun recalcul.
    const aligned = interpolate(from, mid, 0.4);
    await emitGeo(page, { ...aligned, heading: routeHeading, speed: 10 });
    await expect(page.locator('.nav-speed')).toContainText('36 km/h');
    await page.waitForTimeout(400);
    expect(requests, 'aucun recalcul lorsque le cap suit la route').toHaveLength(1);

    // Demi-tour sur le même tracé : progression lente et continue cohérente avec
    // 10 m/s (≈ 2 m par relevé) pour que le filtre suive sans rejeter de saut.
    // Un premier relevé à contre-sens ne déclenche pas de recalcul.
    const uTurnFirst = interpolate(from, mid, 0.397);
    await emitGeo(page, { ...uTurnFirst, heading: wrongWayHeading, speed: 10 });
    await page.waitForTimeout(400);
    expect(requests, 'premier relevé à contre-sens sans recalcul immédiat').toHaveLength(1);

    // Deuxième relevé consécutif à contre-sens (toujours sur le tracé) : recalcul immédiat.
    const uTurnSecond = interpolate(from, mid, 0.394);
    await emitGeo(page, { ...uTurnSecond, heading: wrongWayHeading, speed: 10 });
    await expect.poll(() => requests.length).toBe(2);
    const reroute = requests[1];
    expect(Number(reroute.searchParams.get('fromLat'))).toBeCloseTo(uTurnSecond.lat, 4);
    expect(Number(reroute.searchParams.get('fromLon'))).toBeCloseTo(uTurnSecond.lon, 4);
    expect(reroute.searchParams.get('toLat')).toBe('45.75781');
    expect(reroute.searchParams.get('toLon')).toBe('4.83201');
    expect(reroute.searchParams.get('profile')).toBe('car');
    expect(reroute.searchParams.get('alternatives')).toBe('0');
    expect(reroute.searchParams.get('traffic')).toBe('false');

    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    await expect(page.locator('.nav-reroute-error')).toHaveCount(0);
    const afterReroute = await readGeoMock(page);
    expect(afterReroute.speech.at(-1)).toContain('Itinéraire recalculé.');
    expect(afterReroute.speech.at(-1)).toContain(MOCK_STREET_START);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-wrong-way.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('recalcule après une déviation de direction intermédiaire dans le corridor', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const routeHeading = bearingDegrees(from, mid);
    const crossHeading = (routeHeading + 90) % 360;
    const base = interpolate(from, mid, 0.4);
    const movePerpendicular = (meters: number) => {
      const dLat = (meters * Math.cos(toRadians(crossHeading))) / 111_320;
      const dLon =
        (meters * Math.sin(toRadians(crossHeading))) /
        (111_320 * Math.cos(toRadians(base.lat)));
      return { lat: base.lat + dLat, lon: base.lon + dLon };
    };

    // Cap aligné sur le premier segment : aucun recalcul.
    await emitGeo(page, { ...base, heading: routeHeading, speed: 10 });
    await page.waitForTimeout(200);
    expect(requests, 'aucun recalcul sur un cap aligné').toHaveLength(1);

    // Rue transversale : cap et déplacement à ~90° du tracé, à moins de 25 m
    // latéraux (ni contresens franc, ni hors itinéraire, ni dérive latérale).
    for (let index = 1; index <= 3; index += 1) {
      await emitGeo(page, { ...movePerpendicular(index * 5), heading: crossHeading, speed: 10 });
    }
    await page.waitForTimeout(200);
    expect(requests, 'déviation intermédiaire non encore confirmée').toHaveLength(1);

    // Quatrième relevé consécutif hors axe : recalcul déclenché.
    const deviatedPosition = movePerpendicular(20);
    await emitGeo(page, { ...deviatedPosition, heading: crossHeading, speed: 10 });
    await expect.poll(() => requests.length).toBe(2);
    const reroute = requests[1];
    expect(Number(reroute.searchParams.get('fromLat'))).toBeCloseTo(deviatedPosition.lat, 3);
    expect(Number(reroute.searchParams.get('fromLon'))).toBeCloseTo(deviatedPosition.lon, 3);
    expect(reroute.searchParams.get('toLat')).toBe('45.75781');
    expect(reroute.searchParams.get('toLon')).toBe('4.83201');

    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    await expect(page.locator('.nav-reroute-error')).toHaveCount(0);
    const afterReroute = await readGeoMock(page);
    expect(afterReroute.speech.at(-1)).toContain('Itinéraire recalculé.');
    expect(afterReroute.speech.at(-1)).toContain(MOCK_STREET_START);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-deviation.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('recalcule après une dérive latérale soutenue dans le corridor', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const routeHeading = bearingDegrees(from, mid);
    // Rue parallèle à ~30 m du tracé : dans le corridor de 45 m, au-delà du
    // seuil de dérive latérale (25 m), sans écart de cap.
    const parallelAt = (fraction: number) => {
      const point = interpolate(from, mid, fraction);
      const right = (routeHeading + 90) % 360;
      const offsetMeters = 30;
      return {
        lat: point.lat + (offsetMeters * Math.cos(toRadians(right))) / 111_320,
        lon:
          point.lon +
          (offsetMeters * Math.sin(toRadians(right))) /
            (111_320 * Math.cos(toRadians(point.lat))),
      };
    };

    // 35 m entre chaque relevé à 10 m/s : horodatage espacé de 3,5 s pour rester
    // physiquement plausible et laisser le filtre suivre la trajectoire parallèle.
    const geoBase = Date.now();
    await emitGeo(page, {
      ...interpolate(from, mid, 0.35),
      heading: routeHeading,
      speed: 10,
      timestamp: geoBase,
    });
    await page.waitForTimeout(200);
    expect(requests, 'aucun recalcul sur l’axe').toHaveLength(1);

    for (let index = 1; index <= 3; index += 1) {
      await emitGeo(page, {
        ...parallelAt(0.35 + index * 0.05),
        heading: routeHeading,
        speed: 10,
        timestamp: geoBase + index * 3500,
      });
    }
    await page.waitForTimeout(200);
    expect(requests, 'dérive latérale non encore confirmée').toHaveLength(1);

    const driftedPosition = parallelAt(0.55);
    await emitGeo(page, {
      ...driftedPosition,
      heading: routeHeading,
      speed: 10,
      timestamp: geoBase + 4 * 3500,
    });
    await expect.poll(() => requests.length).toBe(2);
    const reroute = requests[1];
    const rerouteFrom = {
      lat: Number(reroute.searchParams.get('fromLat')),
      lon: Number(reroute.searchParams.get('fromLon')),
    };
    expect(haversineMeters(rerouteFrom, driftedPosition)).toBeLessThan(8);
    expect(reroute.searchParams.get('alternatives')).toBe('0');

    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    await expect(page.locator('.nav-reroute-error')).toHaveCount(0);
    const afterReroute = await readGeoMock(page);
    expect(afterReroute.speech.at(-1)).toContain('Itinéraire recalculé.');

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-drift.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('recalcule après un recul lent le long de l’itinéraire', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const routeHeading = bearingDegrees(from, mid);

    // Cap encore aligné (ou GPS figé) mais progression décroissante à 1,5 m/s :
    // quatre relevés lents reculant de ~7 m chacun déclenchent le recalcul.
    await emitGeo(page, { ...interpolate(from, mid, 0.6), heading: routeHeading, speed: 1.5 });
    for (let index = 1; index <= 3; index += 1) {
      await emitGeo(page, {
        ...interpolate(from, mid, 0.6 - index * 0.01),
        heading: routeHeading,
        speed: 1.5,
      });
    }
    await page.waitForTimeout(200);
    expect(requests, 'recul lent non encore confirmé').toHaveLength(1);

    const reversedPosition = interpolate(from, mid, 0.56);
    await emitGeo(page, { ...reversedPosition, heading: routeHeading, speed: 1.5 });
    await expect.poll(() => requests.length).toBe(2);
    const reroute = requests[1];
    expect(Number(reroute.searchParams.get('fromLat'))).toBeCloseTo(reversedPosition.lat, 3);
    expect(Number(reroute.searchParams.get('fromLon'))).toBeCloseTo(reversedPosition.lon, 3);
    expect(reroute.searchParams.get('alternatives')).toBe('0');

    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    await expect(page.locator('.nav-reroute-error')).toHaveCount(0);
    const afterReroute = await readGeoMock(page);
    expect(afterReroute.speech.at(-1)).toContain('Itinéraire recalculé.');

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-reverse.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche la cohérence entre le cap utilisateur et la direction de l’itinéraire', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const to = DESTINATION_LYON;
    const mid = primaryMidpoint(from, to);
    const routeHeading = bearingDegrees(from, mid);
    const indicator = page.locator('.nav-summary .nav-coherence');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('role', 'img');

    // Cap aligné : flèche utilisateur dans le sens de l'itinéraire.
    await emitGeo(page, { ...from, heading: routeHeading, speed: 10 });
    await expect(indicator).toHaveAttribute('data-status', 'aligned');
    await expect(indicator).toHaveAttribute(
      'aria-label',
      /Cap : Direction alignée avec l’itinéraire/,
    );
    await expect(indicator.locator('.nav-coherence-route')).toBeVisible();
    await expect(indicator.locator('.nav-coherence-user')).toBeVisible();
    expect(requests, 'aucun recalcul sur un cap aligné').toHaveLength(1);

    // Cap décalé de 70° : visualisation d'un écart, sans recalcul.
    const deviatingHeading = (routeHeading + 70) % 360;
    await emitGeo(page, { ...from, heading: deviatingHeading, speed: 10 });
    await expect(indicator).toHaveAttribute('data-status', 'deviating');
    await expect(indicator).toHaveAttribute(
      'aria-label',
      /Cap : Direction décalée de 70° par rapport à l’itinéraire\./,
    );
    expect(requests, 'aucun recalcul sur un simple écart').toHaveLength(1);

    // Cap opposé à vitesse exploitable : contresens signalé visuellement.
    const wrongWayHeading = (routeHeading + 180) % 360;
    await emitGeo(page, { ...from, heading: wrongWayHeading, speed: 10 });
    await expect(indicator).toHaveAttribute('data-status', 'wrong-way');
    await expect(indicator).toHaveAttribute(
      'aria-label',
      /Cap : Direction opposée à l’itinéraire \(écart 180°\)\./,
    );
    expect(requests, 'premier relevé à contre-sens sans recalcul immédiat').toHaveLength(1);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-direction.png`,
    });

    // Le détail (speed-dial) reprend le statut, l'angle et la légende des deux flèches.
    await page.locator('.nav-dial-toggle').click();
    await expect(page.locator('.nav-coherence-detail-status')).toHaveText('Contresens');
    await expect(page.locator('.nav-coherence-detail-angle')).toContainText('180°');
    const legend = page.locator('.nav-coherence-legend');
    await expect(legend).toContainText('Vous');
    await expect(legend).toContainText('Itinéraire');
    await assertNavigationLayout(page, { dialOpen: true });
    await page.locator('.nav-dial-toggle').click();
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('suit la progression GPS, les annonces vocales, le mode muet et l’arrivée', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('fromLat')).toBe('45.764');
    expect(requests[0].searchParams.get('fromLon')).toBe('4.842');
    expect(requests[0].searchParams.get('traffic')).toBe('false');
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = startPosition;
    const to = DESTINATION_LYON;
    const mid = primaryMidpoint(from, to);
    const segmentAB = haversineMeters(from, mid);
    const segmentBC = haversineMeters(mid, to);

    // Attente GPS : aucun relevé encore reçu
    await expect(page.locator('.nav-waiting')).toContainText('Recherche du signal GPS…');
    await expect(page.locator('.nav-waiting-gps')).toContainText('Recherche du signal GPS…');
    expect((await readGeoMock(page)).speech).toEqual([MOCK_STREET_START]);

    // Les positions éloignées sont confirmées par deux relevés cohérents
    // espacés d'une seconde (horodatages contrôlés) : le filtre robuste rejette
    // un saut isolé et ne réaligne la position qu'après confirmation.
    const geoBase = Date.now();
    // Premier relevé sur la route : vitesse, prochaine manœuvre et voies
    await emitGeo(page, { ...from, heading: 10, speed: 12.5, timestamp: geoBase });
    await expect(page.locator('.nav-speed')).toContainText('45 km/h');
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-maneuver-distance')).toHaveText(`${Math.round(segmentAB)} m`);
    await expect(page.locator('.nav-lanes .nav-lane')).toHaveCount(2);
    await expect(page.locator('.nav-lanes .nav-lane').nth(1)).toHaveClass(/active/);
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await expectNavigationHeadingUp(page, 10);
    expect((await readGeoMock(page)).speech).toHaveLength(1);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-navigation.png` });

    // Seuil 500 m : annonce vocale arrondie « Dans 400 mètres… »
    const nearTurn500 = pointBefore(mid, from, 380);
    await emitGeo(page, { ...nearTurn500, heading: 10, speed: 12.5, timestamp: geoBase + 1000 });
    await emitGeo(page, { ...nearTurn500, heading: 10, speed: 12.5, timestamp: geoBase + 2000 });
    await expect(page.locator('.nav-maneuver-distance')).toHaveText('380 m');
    await expect.poll(async () => (await readGeoMock(page)).speech.length).toBe(2);
    expect((await readGeoMock(page)).speech[1]).toBe(
      'Dans 400 mètres, tournez à droite dans Avenue Jean Jaurès',
    );

    // Voix coupée : aucune nouvelle annonce au seuil 200 m
    await page.locator('.nav-voice-btn').click();
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-label', 'Réactiver la voix');
    expect((await readGeoMock(page)).speechCancelled).toBeGreaterThanOrEqual(1);

    const nearTurn200 = pointBefore(mid, from, 160);
    await emitGeo(page, { ...nearTurn200, heading: 10, speed: 12.5, timestamp: geoBase + 3000 });
    await emitGeo(page, { ...nearTurn200, heading: 10, speed: 12.5, timestamp: geoBase + 4000 });
    await expect(page.locator('.nav-maneuver-distance')).toHaveText('160 m');
    expect((await readGeoMock(page)).speech).toHaveLength(2);

    // Réactivation : le seuil « maintenant » est annoncé sans préfixe de distance
    await page.locator('.nav-voice-btn').click();
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-label', 'Couper la voix');
    const nearTurnNow = pointBefore(mid, from, 20);
    await emitGeo(page, { ...nearTurnNow, heading: 10, speed: 12.5, timestamp: geoBase + 5000 });
    await emitGeo(page, { ...nearTurnNow, heading: 10, speed: 12.5, timestamp: geoBase + 6000 });
    await expect(page.locator('.nav-maneuver-distance')).toHaveText('20 m');
    await expect.poll(async () => (await readGeoMock(page)).speech.length).toBe(3);
    expect((await readGeoMock(page)).speech[2]).toBe(MOCK_STREET_TURN);

    // Après le virage : direction la destination et cap transmis au marqueur/carte
    const afterTurn = interpolate(mid, to, 0.1);
    await emitGeo(page, { ...afterTurn, heading: 90, speed: 20, timestamp: geoBase + 7000 });
    await emitGeo(page, { ...afterTurn, heading: 90, speed: 20, timestamp: geoBase + 8000 });
    await expect(page.locator('.nav-instruction')).toHaveText('Direction Lyon');
    await expect(page.locator('.nav-lanes')).toHaveCount(0);
    await expectNavigationHeadingUp(page, 90);
    await expect(page.locator('.nav-speed')).toContainText('72 km/h');

    // Arrivée : panneau d’arrivée, annonce vocale et libération du suivi GPS
    const nearArrival = pointBefore(to, mid, 8);
    await emitGeo(page, { ...nearArrival, heading: 90, speed: 5, timestamp: geoBase + 9000 });
    await emitGeo(page, { ...nearArrival, heading: 90, speed: 5, timestamp: geoBase + 10000 });
    await expect(page.locator('.nav-arrived')).toBeVisible();
    await expect(page.locator('.nav-arrived')).toContainText('Vous êtes arrivé');
    await expect(page.locator('.nav-arrived')).toContainText('Lyon');
    await expect(page.locator('.nav-finish-btn')).toHaveText('Terminer');
    await expect.poll(async () => (await readGeoMock(page)).speech.length).toBe(4);
    expect((await readGeoMock(page)).speech[3]).toBe('Vous êtes arrivé à destination.');
    const arrivedState = await readGeoMock(page);
    expect(arrivedState.activeWatchers).toBe(0);
    expect(arrivedState.cleared.length).toBeGreaterThanOrEqual(1);

    await page.waitForTimeout(700);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-arrived.png`,
    });

    // Terminer : retour à la carte et aux overlays standards
    await page.locator('.nav-finish-btn').click();
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect(page.locator('.nav-panel-anchor')).toHaveCount(0);
    await expect(page.locator('.top-hud')).toBeVisible();
    await expect(page.locator('.map-dock')).toBeVisible();
    await expect(page.locator('.route-planner')).toBeVisible();
    await expect(page.locator('.fr-user-marker--navigating')).toHaveCount(0);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche un HUD compact, un speed-dial accessible et place le marqueur sous le centre pour anticiper', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    await emitGeo(page, { ...from, heading: 30, speed: 10 });
    await expect(page.locator('.nav-speed')).toContainText('36 km/h');
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await expect(page.locator('.nav-speed-limit')).toBeVisible();
    await expect(page.locator('.nav-remaining-duration')).toBeVisible();

    const summary = page.locator('.nav-summary');
    const toggle = page.locator('.nav-dial-toggle');
    const dial = page.locator('.nav-dial-panel');
    await expect(summary).toBeVisible();
    // Vitesse instantanée et limitation sont affichées dans deux cadrans ronds
    // dédiés en bas à gauche, en dehors du résumé compact de droite.
    const cluster = page.locator('.nav-speed-cluster');
    await expect(cluster).toBeVisible();
    await expect(cluster).toHaveAttribute('aria-label', 'Vitesse instantanée et limite de vitesse');
    await expect(cluster.locator('.nav-speed')).toHaveAttribute(
      'aria-label',
      'Vitesse instantanée : 36 km/h',
    );
    await expect(cluster.locator('.nav-speed-value')).toHaveText('36');
    await expect(cluster.locator('.nav-speed-unit')).toHaveText('km/h');
    await expect(cluster.locator('.nav-speed-limit')).toHaveAttribute(
      'aria-label',
      'Limite de vitesse : 50 km/h',
    );
    await expect(cluster.locator('.nav-speed-limit-sign')).toHaveText('50');
    await expect(summary.locator('.nav-speed')).toHaveCount(0);
    await expect(summary.locator('.nav-speed-limit')).toHaveCount(0);
    await expect(summary.locator('.nav-remaining-duration')).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAttribute('aria-controls', 'nav-dial-details');
    await expect(toggle).toHaveAttribute('aria-label', 'Afficher les détails et actions de navigation');
    await expect(dial).toBeHidden();
    // Les informations secondaires et l'arrêt ne sont pas affichés dans le HUD compact.
    await expect(page.locator('.nav-remaining-distance')).toBeHidden();
    await expect(page.locator('.nav-eta')).toBeHidden();
    await expect(page.locator('.nav-stop-btn')).toBeHidden();
    await expect(page.locator('.nav-arrived')).toHaveCount(0);

    await page.waitForTimeout(900);
    await assertNavigationLayout(page);
    const summaryRect = await getRect(summary);
    expect(summaryRect.height, 'HUD bas compact').toBeLessThanOrEqual(72);

    // Le marqueur est sous le centre (≈ 68 % de la hauteur) : la majorité de la
    // carte montre la route à venir devant le véhicule.
    const metrics = await navigationMarkerMetrics(page);
    expect(metrics.ratioY, 'marqueur sous le centre pour anticiper').toBeGreaterThan(0.62);
    expect(metrics.ratioY, 'marqueur dans la partie basse sans être collé au HUD').toBeLessThan(0.74);
    expect(
      metrics.centerY - metrics.stage.y,
      'marqueur nettement plus bas que le milieu de la carte',
    ).toBeGreaterThan(metrics.stage.height / 2 + 40);
    expect(metrics.horizontalOffset, 'marqueur centré horizontalement').toBeLessThan(20);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-hud.png`,
    });

    // Speed-dial ouvert : détails, destination et arrêt accessibles, sans casser le cadrage.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAttribute('aria-label', 'Fermer les détails et actions de navigation');
    await expect(dial).toBeVisible();
    await expect(dial).toHaveAttribute('aria-label', 'Détails et actions de navigation');
    await expect(page.locator('.nav-remaining-distance')).toBeVisible();
    await expect(page.locator('.nav-remaining-distance')).not.toBeEmpty();
    await expect(page.locator('.nav-eta')).toBeVisible();
    await expect(page.locator('.nav-eta')).toHaveText(/^\d{2}:\d{2}$/);
    await expect(dial).toContainText('Destination');
    await expect(dial).toContainText('Lyon');
    const stopButton = page.locator('.nav-stop-btn');
    await expect(stopButton).toBeVisible();
    await expect(stopButton).toContainText('Arrêter la navigation');
    await assertNavigationLayout(page, { dialOpen: true });
    await expect
      .poll(async () => Math.abs((await navigationMarkerMetrics(page)).ratioY - metrics.ratioY), {
        timeout: 5_000,
      })
      .toBeLessThan(0.03);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-hud-dial.png`,
    });

    // Fermeture du speed-dial : le HUD compact reste seul visible.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(dial).toBeHidden();
    await expect(stopButton).toBeHidden();

    // Arrêt via le speed-dial : retour aux overlays standards.
    await stopNavigationFromDial(page);
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect(page.locator('.nav-panel-anchor')).toHaveCount(0);
    await expect(page.locator('.top-hud')).toBeVisible();
    await expect(page.locator('.map-dock')).toBeVisible();
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche le refus GPS pendant la navigation, permet de réessayer et reprend le guidage', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);
    await assertNavigationLayout(page);

    await emitGeoError(page, 1, 'User denied Geolocation');
    const gpsError = page.locator('.nav-gps-error');
    await expect(gpsError).toBeVisible();
    await expect(gpsError).toContainText(
      'Autorisation de localisation refusée. Activez le GPS pour continuer le guidage.',
    );
    await expect(page.locator('.nav-retry-gps-btn')).toHaveText('Réessayer');
    await expect(page.locator('.nav-waiting-gps')).toHaveCount(0);
    await expect(page.locator('.nav-waiting')).toContainText('Recherche du signal GPS…');
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-gps-denied.png`,
    });

    await page.locator('.nav-retry-gps-btn').click();
    await expect(gpsError).toHaveCount(0);
    await expect(page.locator('.nav-waiting-gps')).toContainText('Recherche du signal GPS…');
    let geoState = await readGeoMock(page);
    expect(geoState.watchOptions).toHaveLength(2);
    expect(geoState.watchOptions[0]).toMatchObject({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });
    expect(geoState.cleared).toHaveLength(1);
    expect(geoState.activeWatchers).toBe(1);

    const from = parseCoords(requests[0]);
    await emitGeo(page, { ...from, heading: 45, speed: 8 });
    await expect(page.locator('.nav-gps-error')).toHaveCount(0);
    await expect(page.locator('.nav-waiting-gps')).toHaveCount(0);
    await expect(page.locator('.nav-speed')).toContainText('29 km/h');
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-lanes .nav-lane')).toHaveCount(2);
    await expectNavigationHeadingUp(page, 45);

    await stopNavigationFromDial(page);
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect(page.locator('.top-hud')).toBeVisible();
    geoState = await readGeoMock(page);
    expect(geoState.activeWatchers).toBe(0);
    expect(geoState.cleared).toHaveLength(2);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('maintient l’écran allumé pendant la navigation et le libère à l’arrivée ou à l’arrêt', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    let wakeState = await readGeoMock(page);
    expect(wakeState.wakeRequests).toEqual([]);
    expect(wakeState.activeWakeLocks).toBe(0);

    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);
    await expect.poll(async () => (await readGeoMock(page)).activeWakeLocks).toBe(1);
    wakeState = await readGeoMock(page);
    expect(wakeState.wakeRequests).toEqual(['screen']);

    // Un recalcul conserve le verrou sans nouvelle demande. Sortie d’itinéraire
    // plausible (≈ 150 m du tracé) : premier relevé initiant le filtre, second
    // cohérent confirmant l'écart hors corridor.
    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const far = { lat: mid.lat + 0.0015, lon: mid.lon + 0.0015 };
    await emitGeo(page, { ...far, heading: 30, speed: 10 });
    await emitGeo(page, { ...far, lat: far.lat + 0.0002, heading: 30, speed: 10 });
    await expect.poll(() => requests.length).toBe(2);
    await expect(page.locator('.nav-notice-info')).toContainText('Itinéraire recalculé.');
    wakeState = await readGeoMock(page);
    expect(wakeState.activeWakeLocks).toBe(1);
    expect(wakeState.wakeRequests).toEqual(['screen']);

    // Arrivée : deux relevés cohérents à destination (le filtre réaligne après
    // confirmation du saut) ; l'écran peut alors s'éteindre.
    const arrivalBase = Date.now() + 5000;
    await emitGeo(page, { ...DESTINATION_LYON, heading: 90, speed: 0, timestamp: arrivalBase });
    await emitGeo(page, {
      ...DESTINATION_LYON,
      heading: 90,
      speed: 0,
      timestamp: arrivalBase + 1000,
    });
    await expect(page.locator('.nav-arrived')).toBeVisible();
    await expect.poll(async () => (await readGeoMock(page)).activeWakeLocks).toBe(0);
    wakeState = await readGeoMock(page);
    expect(wakeState.wakeReleases).toBe(1);

    // Terminer puis redémarrer : nouveau verrou, libéré à l'arrêt manuel.
    await page.locator('.nav-finish-btn').click();
    await expect(planner).toBeVisible();
    await planner.locator('.route-start-btn').click();
    await expect.poll(async () => (await readGeoMock(page)).activeWakeLocks).toBe(1);
    await stopNavigationFromDial(page);
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect.poll(async () => (await readGeoMock(page)).activeWakeLocks).toBe(0);
    wakeState = await readGeoMock(page);
    expect(wakeState.wakeRequests).toEqual(['screen', 'screen']);
    expect(wakeState.wakeReleases).toBe(2);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche le bouton Recentrer après un déplacement manuel pendant la navigation et reprend le suivi', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    let mapTileResponses = 0;
    page.on('response', response => {
      if (response.url().includes('tiles.openfreemap.org') && response.ok()) mapTileResponses += 1;
    });

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    await emitGeo(page, { lat: from.lat, lon: from.lon, heading: 30, speed: 10 });
    const marker = page.locator('.fr-user-marker--navigating');
    await expect(marker).toBeVisible();
    await expect(page.locator('.nav-recenter-btn')).toHaveCount(0);

    // Le marqueur est volontairement placé sous le centre de la carte (~68 % de
    // la hauteur) pour laisser davantage de route à venir visible devant.
    const navigationCenter = async () => {
      const stageRect = await getRect(page.locator('.map-stage'));
      return {
        x: stageRect.x + stageRect.width / 2,
        y: stageRect.y + stageRect.height * NAVIGATION_MARKER_RATIO,
      };
    };
    const markerOffset = async () => {
      const center = await navigationCenter();
      const rect = await getRect(marker);
      return Math.hypot(rect.x + rect.width / 2 - center.x, rect.y + rect.height / 2 - center.y);
    };
    await expect.poll(markerOffset, { timeout: 10_000 }).toBeLessThan(40);

    const stage = await getRect(page.locator('.map-stage'));
    const card = await getRect(page.locator('.nav-card'));
    const panel = await getRect(page.locator('.nav-panel'));
    const dragY = card.bottom + (panel.y - card.bottom) / 2;
    const dragX = stage.x + stage.width * 0.3;

    // Glisser la carte hors du marqueur suspend le suivi automatique et affiche le bouton.
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX + 110, dragY, { steps: 12 });
    await page.mouse.up();

    const recenter = page.locator('.nav-recenter-btn');
    await expect(recenter).toBeVisible();
    await expect(recenter).toContainText('Recentrer');
    await expect(recenter).toHaveAttribute('aria-label', 'Recentrer la carte sur ma position');
    expect(await markerOffset()).toBeGreaterThan(60);

    // Le suivi est suspendu : un nouveau relevé GPS ne recentre pas la carte.
    await emitGeo(page, { lat: from.lat, lon: from.lon, heading: 30, speed: 10 });
    await page.waitForTimeout(900);
    expect(await markerOffset()).toBeGreaterThan(60);
    await expect(recenter).toBeVisible();

    await assertInsideViewport(page, recenter, 'Bouton Recentrer');
    const recenterRect = await getRect(recenter);
    for (const [locator, label] of [
      [page.locator('.nav-card'), 'Carte d’instruction'],
      [page.locator('.nav-panel'), 'Panneau de navigation'],
      [page.locator('ion-tab-bar'), 'Barre d’onglets'],
    ] as const) {
      expect(
        rectsOverlap(recenterRect, await getRect(locator)),
        `Recentrer sans chevauchement avec ${label}`,
      ).toBe(false);
    }
    // S'assure que la carte est peinte (tuiles chargées) pour une capture lisible.
    await expect.poll(() => mapTileResponses, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-recenter.png`,
    });

    // Un clic sur Recentrer réactive le suivi et ramène le marqueur au centre de navigation.
    await recenter.click();
    await expect(recenter).toHaveCount(0);
    await expect.poll(markerOffset, { timeout: 10_000 }).toBeLessThan(40);

    // Le suivi reprend : une nouvelle position est bien suivie.
    const next = interpolate(from, mid, 0.4);
    await emitGeo(page, { lat: next.lat, lon: next.lon, heading: 30, speed: 10 });
    await expect.poll(markerOffset, { timeout: 10_000 }).toBeLessThan(40);
    await expect(page.locator('.nav-recenter-btn')).toHaveCount(0);

    // Un zoom manuel suspend également le suivi et propose à nouveau le recentrage.
    await page.mouse.move(stage.x + stage.width * 0.5, dragY);
    await page.mouse.wheel(0, -400);
    await expect(page.locator('.nav-recenter-btn')).toBeVisible();
    await page.locator('.nav-recenter-btn').click();
    await expect(page.locator('.nav-recenter-btn')).toHaveCount(0);
    await expect.poll(markerOffset, { timeout: 10_000 }).toBeLessThan(40);

    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('gère l’échec du recalcul puis la coupure réseau hors itinéraire sans perdre le guidage', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests: URL[] = [];
    await page.route('**/api/routing/route**', route => {
      const url = new URL(route.request().url());
      requests.push(url);
      if (requests.length === 1) {
        const from = parseCoords(url);
        const to = {
          lat: Number(url.searchParams.get('toLat')),
          lon: Number(url.searchParams.get('toLon')),
        };
        const profile = url.searchParams.get('profile') ?? 'car';
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ routes: buildMockRoutes(profile, from, to) }),
        });
      }
      return route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 504, message: 'Timeout' }),
      });
    });
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const to = DESTINATION_LYON;
    const mid = primaryMidpoint(from, to);
    const far = { lat: mid.lat + 0.06, lon: mid.lon + 0.06 };

    await emitGeo(page, { ...far, heading: 0, speed: 10 });
    await emitGeo(page, { ...far, lat: far.lat + 0.0002, heading: 0, speed: 10 });
    await expect.poll(() => requests.length).toBe(2);
    const rerouteError = page.locator('.nav-reroute-error');
    await expect(rerouteError).toBeVisible();
    await expect(rerouteError).toContainText(
      'Le calcul d’itinéraires met trop de temps à répondre.',
    );
    await expect(page.locator('.nav-offline-notice')).toHaveCount(0);
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-reroute-error.png`,
    });

    // Arrêt puis redémarrage depuis le HUD resté ouvert
    await stopNavigationFromDial(page);
    await expect(page.locator('.route-planner')).toBeVisible();
    await expect(page.locator('.route-start-btn')).toBeVisible();

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    await page.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);
    await expect(page.locator('.nav-offline-notice')).toContainText(
      'Connexion réseau interrompue. Le guidage continue, le recalcul automatique est indisponible.',
    );

    // Hors ligne : le recalcul est court-circuité avec un message dédié, sans nouvelle requête
    await emitGeo(page, { ...far, heading: 0, speed: 10 });
    await emitGeo(page, { ...far, lat: far.lat + 0.0002, heading: 0, speed: 10 });
    const offlineError = page.locator('.nav-reroute-error');
    await expect(offlineError).toBeVisible();
    await expect(offlineError).toContainText(
      'Connexion indisponible : impossible de recalculer pour le moment.',
    );
    await expect(page.locator('.nav-offline-notice')).toHaveCount(0);
    expect(requests).toHaveLength(2);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-offline.png`,
    });

    // Retour du réseau : le guidage reste actif
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    });
    await expect(page.locator('.nav-instruction-anchor')).toBeVisible();
    await expect(page.locator('.nav-panel-anchor')).toBeVisible();
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('restaure la navigation après un rafraîchissement de page et l’efface à l’arrêt', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    await emitGeo(page, { lat: from.lat, lon: from.lon, heading: 30, speed: 12.5 });
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-speed')).toContainText('45 km/h');

    // Préférence de voix coupée : doit survivre au rafraîchissement.
    await page.locator('.nav-voice-btn').click();
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-pressed', 'false');

    // Laisse la persistance limitée en débit (1 s) enregistrer l'état courant.
    await page.waitForTimeout(1200);
    expect(
      await page.evaluate(() => window.localStorage.getItem('logposemap.navigation.v1')),
    ).toContain('"navigating"');

    await page.reload();

    // La navigation et le contexte sont restaurés directement, sans repasser par la recherche.
    await expect(page.locator('.nav-panel-anchor')).toBeVisible();
    await assertNavigationOverlaysHidden(page);
    await assertNavigationLayout(page);
    await expect(page.locator('.nav-panel')).toContainText('Lyon');
    await expect(page.locator('.nav-instruction')).toHaveText(MOCK_STREET_TURN);
    await expect(page.locator('.nav-speed')).toContainText('45 km/h');
    await expect(page.locator('.nav-voice-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    expect(
      await page.evaluate(() => window.localStorage.getItem('logposemap.navigation.v1')),
    ).not.toBeNull();
    const restoredGeo = await readGeoMock(page);
    expect(restoredGeo.activeWatchers).toBe(1);
    expect(restoredGeo.activeWakeLocks).toBe(1);

    await page.waitForTimeout(600);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-reload.png`,
    });

    // Arrêt explicite : la navigation persistée est effacée et ne revient plus au rechargement.
    await stopNavigationFromDial(page);
    await expect(page.locator('.top-hud')).toBeVisible();
    expect(
      await page.evaluate(() => window.localStorage.getItem('logposemap.navigation.v1')),
    ).toBeNull();
    await page.reload();
    await expect(page.locator('.top-hud')).toBeVisible();
    await expect(page.locator('.nav-panel-anchor')).toHaveCount(0);
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche la limitation de vitesse, alerte en cas de survitesse et signale un GPS obsolète', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const base = Date.now();
    await emitGeo(page, { lat: from.lat, lon: from.lon, heading: 280, speed: 10, timestamp: base });
    await expect(page.locator('.nav-speed')).toContainText('36 km/h');

    const limitBadge = page.locator('.nav-speed-limit');
    await expect(limitBadge).toBeVisible();
    await expect(limitBadge.locator('.nav-speed-limit-sign')).toHaveText('50');
    await expect(limitBadge).toContainText('Limite 50 km/h');
    await expect(limitBadge).toHaveAttribute('aria-label', 'Limite de vitesse : 50 km/h');
    await expect(limitBadge).not.toHaveClass(/nav-speed-limit--exceeded/);
    await expect(page.locator('.nav-overspeed')).toHaveCount(0);

    // 72 km/h pour une limitation à 50 km/h : badge en alerte et avertissement explicite.
    await emitGeo(page, {
      lat: from.lat,
      lon: from.lon,
      heading: 280,
      speed: 20,
      timestamp: base + 1000,
    });
    await expect(page.locator('.nav-speed')).toContainText('72 km/h');
    await expect(limitBadge).toHaveClass(/nav-speed-limit--exceeded/);
    const overspeed = page.locator('.nav-overspeed');
    await expect(overspeed).toBeVisible();
    await expect(overspeed).toHaveAttribute('role', 'alert');
    await expect(overspeed).toContainText(
      'Vitesse excessive : 72 km/h pour une limite de 50 km/h. Ralentissez.',
    );
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-overspeed.png`,
    });

    // 54 km/h : dans la tolérance de 5 km/h, l'alerte disparaît.
    await emitGeo(page, {
      lat: from.lat,
      lon: from.lon,
      heading: 280,
      speed: 15,
      timestamp: base + 2000,
    });
    await expect(page.locator('.nav-speed')).toContainText('54 km/h');
    await expect(page.locator('.nav-overspeed')).toHaveCount(0);
    await expect(limitBadge).not.toHaveClass(/nav-speed-limit--exceeded/);

    // Plus aucun relevé pendant plus de 12 s : signal GPS obsolète affiché.
    await page.waitForTimeout(12_500);
    const stale = page.locator('.nav-gps-stale');
    await expect(stale).toBeVisible();
    await expect(stale).toHaveAttribute('role', 'status');
    await expect(stale).toContainText(
      'Signal GPS obsolète. Vérifiez la réception GPS pour actualiser votre position.',
    );
    await expect(page.locator('.nav-notice-info')).toHaveCount(0);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-gps-stale.png`,
    });

    // Un relevé frais efface l'alerte et met à jour la vitesse.
    await emitGeo(page, {
      lat: from.lat,
      lon: from.lon,
      heading: 100,
      speed: 10,
      timestamp: Date.now(),
    });
    await expect(page.locator('.nav-gps-stale')).toHaveCount(0);
    await expect(page.locator('.nav-speed')).toContainText('36 km/h');
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('simule une navigation fluide à 1000 km/h et détecte l’arrivée par dépassement', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const routePoints = [from, mid, DESTINATION_LYON];
    const routeLength = haversineMeters(from, mid) + haversineMeters(mid, DESTINATION_LYON);
    const speedKmh = 1000;
    const speedMetersPerSecond = speedKmh / 3.6;
    const stepDistance = speedMetersPerSecond; // 1 s à 1000 km/h ≈ 278 m
    const base = Date.now();

    await emitGeo(page, {
      ...pointAlongRoute(routePoints, 0),
      heading: 0,
      speed: speedMetersPerSecond,
      timestamp: base,
    });
    await expect(page.locator('.nav-speed')).toContainText('1000 km/h');
    await expect(page.locator('.nav-speed-limit-sign')).toHaveText('50');
    await expect(page.locator('.nav-overspeed')).toBeVisible();
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();

    // Deuxième relevé une seconde plus tard : saut isolé de 278 m, mémorisé
    // comme candidat de réalignement par le filtre robuste (position inchangée).
    await emitGeo(page, {
      ...pointAlongRoute(routePoints, stepDistance),
      heading: 0,
      speed: speedMetersPerSecond,
      timestamp: base + 1000,
    });
    await page.waitForTimeout(150);

    // Troisième relevé une seconde plus tard, avec un virage à 90° : deux
    // relevés cohérents à 1000 km/h confirment le réalignement, puis la carte
    // pivote progressivement de 0° à 90° et la flèche reste alignée sur le haut
    // de l'écran (cap en haut). L'émission est faite au début de la fenêtre
    // d'échantillonnage pour ne pas dépendre de la latence Playwright.
    const turnSample = {
      ...pointAlongRoute(routePoints, stepDistance * 2),
      heading: 90,
      speed: speedMetersPerSecond,
      timestamp: base + 2000,
    };
    const frames = await page.evaluate(async payload => {
      type Frame = { t: number; angle: number; bearing: number };
      const w = window as unknown as { __emitGeo: (sample: typeof payload) => void };
      const recorded: Frame[] = [];
      const start = performance.now();
      w.__emitGeo(payload);
      return await new Promise<Frame[]>(resolve => {
        const record = () => {
          const arrow = document.querySelector<HTMLElement>(
            '.fr-user-marker--navigating .fr-user-marker-arrow',
          );
          const marker = arrow?.closest<HTMLElement>('.fr-user-marker');
          if (arrow && marker) {
            const match = /rotate\(([^)]+)deg\)/.exec(arrow.style.transform);
            recorded.push({
              t: performance.now(),
              angle: match ? Number(match[1]) : Number.NaN,
              bearing: Number(marker.dataset.mapBearing),
            });
          }
          if (performance.now() - start < 1600) {
            requestAnimationFrame(record);
          } else {
            resolve(recorded);
          }
        };
        requestAnimationFrame(record);
      });
    }, turnSample);
    expect(frames.length).toBeGreaterThan(10);
    let maxBearingStep = 0;
    let hasIntermediateBearing = false;
    for (let index = 0; index < frames.length; index += 1) {
      // La flèche reste pointée vers le haut (alignée sur la route) à chaque frame.
      const arrowDelta = ((frames[index].angle + 540) % 360) - 180;
      expect(Math.abs(arrowDelta), 'flèche alignée sur le cap en haut').toBeLessThan(2);
      if (index > 0) {
        const delta =
          ((frames[index].bearing - frames[index - 1].bearing + 540) % 360) - 180;
        maxBearingStep = Math.max(maxBearingStep, Math.abs(delta));
      }
      if (frames[index].bearing > 15 && frames[index].bearing < 75) {
        hasIntermediateBearing = true;
      }
    }
    // Aucun saut 0° → 90° de la caméra en une frame (tolérance de 45° pour
    // absorber une frame plus longue sous charge Playwright).
    expect(maxBearingStep).toBeLessThan(45);
    expect(hasIntermediateBearing).toBe(true);
    expect(frames[frames.length - 1].bearing).toBeGreaterThan(89);
    expect(frames[frames.length - 1].bearing).toBeLessThanOrEqual(90.01);

    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-highspeed.png`,
    });

    // Poursuit à 1000 km/h jusqu'au dépassement de la destination (moins de 1 km après).
    const overshootIndex = Math.ceil(routeLength / stepDistance);
    expect(overshootIndex).toBeGreaterThanOrEqual(3);
    for (let index = 3; index <= overshootIndex; index += 1) {
      await emitGeo(page, {
        ...pointAlongRoute(routePoints, stepDistance * index),
        heading: 120,
        speed: speedMetersPerSecond,
        timestamp: base + index * 1000,
      });
    }

    await expect(page.locator('.nav-arrived')).toBeVisible();
    await expect(page.locator('.nav-arrived')).toContainText('Vous êtes arrivé');
    await expect(page.locator('.nav-arrived')).toContainText('Lyon');
    await expect(page.locator('.nav-speed-limit')).toHaveCount(0);
    const arrivedGeo = await readGeoMock(page);
    expect(arrivedGeo.activeWatchers).toBe(0);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('garde la direction et le centre de la vue après un tournant, flèche alignée sur le cap', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const readArrow = () =>
      page.evaluate(() => {
        const arrow = document.querySelector<HTMLElement>(
          '.fr-user-marker--navigating .fr-user-marker-arrow',
        );
        const marker = arrow?.closest<HTMLElement>('.fr-user-marker');
        const match = /rotate\(([^)]+)deg\)/.exec(arrow?.style.transform ?? '');
        const wrap = (value: number) => ((value % 360) + 360) % 360;
        const heading = Number(marker?.dataset.heading);
        const mapBearing = Number(marker?.dataset.mapBearing);
        const angle = match ? Number(match[1]) : Number.NaN;
        return {
          angle: wrap(angle),
          heading,
          mapBearing,
          relative: wrap(heading - mapBearing),
        };
      });

    // Premier relevé : cap nord (0°). On laisse le lissage se terminer.
    await emitGeo(page, {
      ...from,
      heading: 0,
      speed: 12.5,
      timestamp: Date.now(),
    });
    await expect(page.locator('.nav-speed')).toContainText('45 km/h');
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await page.waitForTimeout(1500);

    const arrow0 = await readArrow();
    // Carte orientée cap en haut (0°) : la flèche pointe vers le haut.
    expect(arrow0.heading).toBeLessThan(10);
    expect(arrow0.mapBearing).toBeLessThan(10);
    expect(arrow0.angle < 10 || arrow0.angle > 350).toBe(true);

    // Second relevé : virage à 180° avec déplacement vers l'ouest.
    const back = { lat: from.lat, lon: from.lon - 0.0003 };
    await emitGeo(page, {
      ...back,
      heading: 180,
      speed: 12.5,
      timestamp: Date.now() + 2000,
    });
    await page.waitForTimeout(2000);

    const arrow1 = await readArrow();
    // La caméra a pivoté à ~180° (sud en haut) et la flèche reste alignée sur
    // le haut de l'écran : elle indique bien la direction de déplacement.
    expect(arrow1.heading).toBeGreaterThan(170);
    expect(arrow1.heading).toBeLessThan(190);
    expect(arrow1.mapBearing).toBeGreaterThan(170);
    expect(arrow1.mapBearing).toBeLessThan(190);
    expect(arrow1.angle < 10 || arrow1.angle > 350).toBe(true);
    expect(arrow1.relative < 5 || arrow1.relative > 355).toBe(true);

    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-heading.png`,
    });

    // Rotation manuelle de la carte : le suivi est suspendu, mais la flèche
    // reste orientée dans la direction réelle du déplacement (heading − bearing).
    const stage = await getRect(page.locator('.map-stage'));
    const rotateX = stage.x + stage.width * 0.25;
    const rotateY = stage.y + stage.height * 0.5;
    await page.mouse.move(rotateX, rotateY);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(rotateX + 160, rotateY + 10, { steps: 14 });
    await page.mouse.up({ button: 'right' });
    await expect(page.locator('.nav-recenter-btn')).toBeVisible();
    await page.waitForTimeout(500);
    const rotated = await readArrow();
    const angleClose = (actual: number, expected: number) => {
      const delta = ((actual - expected + 540) % 360) - 180;
      return Math.abs(delta) < 1;
    };
    expect(rotated.mapBearing).not.toBeCloseTo(rotated.heading, 0);
    expect(angleClose(rotated.angle, rotated.relative), 'flèche alignée sur la carte pivotée').toBe(
      true,
    );

    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('simule une navigation complète du départ à l’arrivée sans GPS réel', async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.772, lon: 4.853 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('fromLat')).toBe('45.772');
    expect(requests[0].searchParams.get('fromLon')).toBe('4.853');
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await expect(planner.locator('.route-start-btn')).toBeVisible();
    const simulateButton = planner.locator('.route-simulate-btn');
    await expect(simulateButton).toBeVisible();
    await expect(simulateButton).toContainText('Simuler la navigation');
    await simulateButton.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-route-simulate-button.png`,
    });

    await simulateButton.click();
    // La simulation démarre immédiatement depuis le départ, en temps réel (×1),
    // sans aucun suivi GPS réel.
    const simulationNotice = page.locator('.nav-simulation');
    await expect(simulationNotice).toBeVisible();
    await expect(simulationNotice).toContainText('Simulation de navigation en cours');
    const scaleSelect = page.locator('.nav-simulation-scale');
    await expect(scaleSelect).toBeVisible();
    await expect(scaleSelect).toHaveValue('1');
    await expect(scaleSelect.locator('option')).toHaveCount(10);
    expect(await scaleSelect.locator('option').allTextContents()).toEqual([
      '×1 temps réel',
      '×2',
      '×3',
      '×4',
      '×5',
      '×6',
      '×7',
      '×8',
      '×9',
      '×10',
    ]);
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    await expect(page.locator('.nav-instruction')).not.toBeEmpty();
    await expect.poll(async () => (await readGeoMock(page)).activeWakeLocks).toBe(1);
    const initialRemaining = (
      await page.locator('.nav-remaining-distance').textContent()
    )?.trim();
    let geoState = await readGeoMock(page);
    expect(geoState.watchOptions, 'aucun watchPosition en simulation').toHaveLength(0);
    expect(geoState.activeWatchers).toBe(0);
    expect(geoState.speech[0]).toBe(MOCK_STREET_START);
    expect(geoState.wakeRequests).toEqual(['screen']);

    const readSimulatedSpeedKmh = async () => {
      const text = (await page.locator('.nav-speed').textContent()) ?? '';
      const match = /([\d,]+)\s*km\/h/.exec(text);
      return match ? Number(match[1].replace(',', '.')) : 0;
    };
    // En temps réel, le véhicule accélère depuis l’arrêt et roule à la limitation
    // de l’étape (50 km/h) sans la dépasser.
    await expect
      .poll(readSimulatedSpeedKmh, { timeout: 6000 })
      .toBeGreaterThan(20);
    await expect.poll(readSimulatedSpeedKmh).toBeLessThanOrEqual(50);
    await expect
      .poll(
        async () => (await page.locator('.nav-remaining-distance').textContent())?.trim() ?? '',
        { timeout: 12_000 },
      )
      .not.toBe(initialRemaining);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-simulation.png`,
    });
    await assertNavigationOverlaysHidden(page);

    // L’utilisateur accélère la simulation en direct jusqu’à ×10.
    await scaleSelect.selectOption('10');
    await expect(scaleSelect).toHaveValue('10');
    await expect
      .poll(async () => (await readGeoMock(page)).speech.length, { timeout: 15_000 })
      .toBeGreaterThan(1);

    // Sans GPS réel, le guidage simulé poursuit seul jusqu’à l’arrivée.
    const arrived = page.locator('.nav-arrived');
    await expect(arrived).toBeVisible({ timeout: 45_000 });
    await expect(arrived).toContainText('Vous êtes arrivé');
    await expect(arrived).toContainText('Lyon');
    await expect(page.locator('.nav-simulation')).toHaveCount(0);
    await expect(page.locator('.nav-simulation-scale')).toHaveCount(0);
    geoState = await readGeoMock(page);
    expect(geoState.watchOptions, 'aucun watchPosition en simulation').toHaveLength(0);
    expect(geoState.activeWatchers).toBe(0);
    expect(geoState.activeWakeLocks).toBe(0);
    expect(geoState.wakeRequests).toEqual(['screen']);
    expect(geoState.speech.at(-1)).toBe('Vous êtes arrivé à destination.');
    await page.waitForTimeout(500);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-simulation-arrived.png`,
    });

    await page.locator('.nav-finish-btn').click();
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect(page.locator('.top-hud')).toBeVisible();
    await expect(page.locator('.map-dock')).toBeVisible();
    await expect(page.locator('.route-planner')).toBeVisible();
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });
});

test.describe('LogPoseMap 0.3.2 — Performance et résilience de la connectivité', () => {
  test('reprend automatiquement le calcul après une coupure réseau transitoire', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await mockGeocodingResults(page);
    const requests: URL[] = [];
    let attempts = 0;
    await page.route('**/api/routing/route**', route => {
      attempts += 1;
      const url = new URL(route.request().url());
      requests.push(url);
      if (attempts === 1) {
        // Coupure réseau transitoire : le client doit réessayer automatiquement.
        return route.abort('failed');
      }
      const from = parseCoords(url);
      const to = {
        lat: Number(url.searchParams.get('toLat')),
        lon: Number(url.searchParams.get('toLon')),
      };
      const profile = url.searchParams.get('profile') ?? 'car';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ routes: buildMockRoutes(profile, from, to) }),
      });
    });
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect(planner.locator('.route-option')).toHaveCount(3, { timeout: 10_000 });
    expect(attempts, 'une seule tentative supplémentaire après la coupure').toBe(2);
    expect(requests).toHaveLength(2);
    await expect(planner.locator('[role="alert"]')).toHaveCount(0);
    await expect(planner.locator('.route-source-notice')).toHaveCount(0);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-route-network-recovery.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('sert un deuxième calcul identique depuis le cache sans requête réseau', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page, { initialPosition: { lat: 45.764, lon: 4.8357 } });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await expect(planner.locator('.route-option')).toHaveCount(3);

    // Ferme puis rouvre le même calcul (même origine GPS, même destination, mêmes options).
    await page.locator('button[aria-label="Fermer le calcul d’itinéraire"]').click();
    await expect(planner).toHaveCount(0);
    await expect(page.locator('.place-sheet')).toBeVisible();
    await page.locator('.place-sheet .btn-primary').click();
    await expect(planner).toBeVisible();
    await expect(planner.locator('.route-option')).toHaveCount(3);
    // Laisse le temps à une éventuelle requête de partir avant de vérifier le cache.
    await page.waitForTimeout(500);
    expect(requests, 'cache hit sans requête supplémentaire').toHaveLength(1);
    await expect(planner.locator('.route-source-notice')).toHaveCount(0);
    await expect(planner.locator('[role="alert"]')).toHaveCount(0);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-route-cache-hit.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('repli sur un itinéraire périmé avec notice quand le service tombe après un succès', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    // Horloge de page contrôlable pour dépasser le TTL de cache (60 s) sans attendre.
    await page.addInitScript(() => {
      const realNow = Date.now.bind(Date);
      let offset = 0;
      Date.now = () => realNow() + offset;
      (window as unknown as { __advanceNow: (ms: number) => void }).__advanceNow = ms => {
        offset += ms;
      };
    });
    await installNavigationMocks(page, { initialPosition: { lat: 45.764, lon: 4.8357 } });
    await mockGeocodingResults(page);
    const requests: URL[] = [];
    let failFollowing = false;
    await page.route('**/api/routing/route**', route => {
      const url = new URL(route.request().url());
      requests.push(url);
      if (failFollowing) {
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 502, message: 'Indisponible' }),
        });
      }
      const from = parseCoords(url);
      const to = {
        lat: Number(url.searchParams.get('toLat')),
        lon: Number(url.searchParams.get('toLon')),
      };
      const profile = url.searchParams.get('profile') ?? 'car';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ routes: buildMockRoutes(profile, from, to) }),
      });
    });
    await page.goto('/tabs/carte');

    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();
    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await expect(planner.locator('.route-source-notice')).toHaveCount(0);

    await page.locator('button[aria-label="Fermer le calcul d’itinéraire"]').click();
    await expect(planner).toHaveCount(0);
    await expect(page.locator('.place-sheet')).toBeVisible();

    // TTL routage dépassé (61 s) puis backend indisponible (502 non réessayé).
    failFollowing = true;
    await page.evaluate(() => {
      (window as unknown as { __advanceNow: (ms: number) => void }).__advanceNow(61_000);
    });
    await page.locator('.place-sheet .btn-primary').click();
    await expect(planner).toBeVisible();

    const notice = planner.locator('.route-source-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(notice).toContainText(
      'Itinéraire affiché depuis le dernier calcul connu (connexion au service momentanément indisponible).',
    );
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await expect(planner.locator('[role="alert"]')).toHaveCount(0);
    expect(requests, 'une seule requête réseau après expiration du cache').toHaveLength(2);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-route-stale-notice.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche la limitation de vitesse de la portion courante le long de l’itinéraire', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    const requests: URL[] = [];
    await page.route('**/api/routing/route**', route => {
      const url = new URL(route.request().url());
      requests.push(url);
      const from = parseCoords(url);
      const to = {
        lat: Number(url.searchParams.get('toLat')),
        lon: Number(url.searchParams.get('toLon')),
      };
      const profile = url.searchParams.get('profile') ?? 'car';
      const routes = buildMockRoutes(profile, from, to).map(item => ({
        ...item,
        // Limitation agrégée d'étape à 50 : les portions doivent primer (30 puis 70).
        steps: item.steps.map(step =>
          step.speedLimitKmh === null ? step : { ...step, speedLimitKmh: 50 },
        ),
        speedLimits: [
          { startGeometryIndex: 0, endGeometryIndex: 1, speedLimitKmh: 30 },
          { startGeometryIndex: 1, endGeometryIndex: 2, speedLimitKmh: 70 },
        ],
      }));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ routes }),
      });
    });
    await page.goto('/tabs/carte');

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const to = DESTINATION_LYON;
    const mid = primaryMidpoint(from, to);
    const base = Date.now();
    const startSample = interpolate(from, mid, 0.1);
    await emitGeo(page, { ...startSample, heading: 100, speed: 8, timestamp: base });

    const limitBadge = page.locator('.nav-speed-limit');
    await expect(limitBadge).toBeVisible();
    await expect(limitBadge.locator('.nav-speed-limit-sign')).toHaveText('30');
    await expect(limitBadge).toHaveAttribute('aria-label', 'Limite de vitesse : 30 km/h');
    await expect(page.locator('.nav-speed')).toContainText('29 km/h');

    // Point sur le second segment (portion à 70), avec un intervalle de temps plausible.
    const laterSample = interpolate(mid, to, 0.35);
    await emitGeo(page, { ...laterSample, heading: 100, speed: 15, timestamp: base + 60_000 });
    await expect(limitBadge.locator('.nav-speed-limit-sign')).toHaveText('70');
    await expect(limitBadge).toHaveAttribute('aria-label', 'Limite de vitesse : 70 km/h');
    await expect(page.locator('.nav-speed')).toContainText('54 km/h');
    await expect(page.locator('.nav-overspeed')).toHaveCount(0);
    await assertNavigationLayout(page);
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-portion-limit.png`,
    });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });
});

test.describe('LogPoseMap 0.4.0 — Lecteur de musique local', () => {
  test('importe des fichiers locaux, lit, met en pause, déplace et enchaîne sans masquer la carte', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/tabs/carte');
    await expect(page.locator('.fr-map-canvas')).toBeVisible();

    await page.locator('.music-hud-btn').click();
    const sheet = page.locator('.music-player-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('.music-local-notice')).toContainText('Stockage local uniquement');
    await expect(page.locator('.music-empty')).toContainText('Aucun morceau importé');

    await page.locator('[data-testid="music-file-input"]').setInputFiles([
      MUSIC_BALADE,
      MUSIC_TRAVERSEE,
      MUSIC_NOTES,
      MUSIC_CORROMPU,
    ]);

    await expect(page.locator('.music-import-notice')).toContainText('2 morceau(x) importé(s).');
    const errorDetails = page.locator('.music-import-errors');
    const errorSummary = page.locator('.music-import-errors-summary');
    const importErrors = page.locator('.music-import-errors li');
    await expect(errorDetails).toBeVisible();
    await expect(errorDetails).not.toHaveAttribute('open', '');
    await expect(errorSummary).toContainText('2 erreur(s) d’import');
    await expect(importErrors.first()).toBeHidden();
    await errorSummary.click();
    await expect(errorDetails).toHaveAttribute('open', '');
    await expect(importErrors).toHaveCount(2);
    await expect(importErrors.nth(0)).toContainText('Format non pris en charge : notes.txt');
    await expect(importErrors.nth(1)).toContainText('Fichier vide ou corrompu : corrompu.wav');
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-music-import-errors.png`,
    });
    await errorSummary.click();
    await expect(errorDetails).not.toHaveAttribute('open', '');
    await expect(importErrors.first()).toBeHidden();
    await expect(page.locator('.music-library-count')).toContainText('2 morceau(x)');
    expect(await page.locator('.music-track-title').allTextContents()).toEqual([
      'Balade nocturne',
      'Traversée',
    ]);
    await expect(page.locator('.music-now-title')).toHaveText('Balade nocturne');
    await expect(page.locator('.music-now-artist')).toHaveText('Artiste test');
    await expect(page.locator('.music-now-album')).toHaveText('Album local');
    await expect(page.locator('.music-time').first()).toContainText('0:00');
    await expect(page.locator('.music-time').last()).toContainText('0:06');
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-music-library.png`,
    });

    const playButton = page.locator('.music-ctrl-btn--play');
    await expect(playButton).toHaveAttribute('aria-label', 'Lire');
    await playButton.click();
    await expect(playButton).toHaveAttribute('aria-label', 'Mettre en pause');
    const seek = page.locator('.music-seek');
    await expect(seek).toHaveAttribute('max', '6');
    await expect
      .poll(async () => Number(await seek.inputValue()), { timeout: 6000 })
      .toBeGreaterThan(0.2);
    await playButton.click();
    await expect(playButton).toHaveAttribute('aria-label', 'Lire');

    await seek.evaluate((element: HTMLInputElement) => {
      element.value = '3';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(seek).toHaveAttribute('aria-valuetext', '0:03 / 0:06');
    await expect(page.locator('.music-time').first()).toContainText('0:03');
    await expect(page.locator('.music-time').last()).toContainText('0:03');

    await page.locator('.music-ctrl-btn[aria-label="Morceau suivant"]').click();
    await expect(page.locator('.music-now-title')).toHaveText('Traversée');
    await expect(
      page.locator('.music-track-item--current .music-track-title'),
    ).toHaveText('Traversée');
    await expect(page.locator('.music-time').last()).toContainText('0:04');

    const searchInput = page.locator('.music-search-input');
    await searchInput.fill('traversee');
    await expect(page.locator('.music-track-item')).toHaveCount(1);
    await expect(page.locator('.music-track-title')).toHaveText('Traversée');
    await searchInput.fill('');
    await expect(page.locator('.music-track-item')).toHaveCount(2);

    await page.locator('.music-close-btn').click();
    await expect(sheet).toHaveCount(0);

    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAttribute('data-ducking', 'false');
    await expect(mini.locator('.mini-player-title')).toHaveText('Traversée');
    await expect(mini.locator('.mini-player-artist')).toHaveText('Artiste test');
    await expect(mini.locator('.mini-player-progress')).toHaveAttribute('role', 'progressbar');
    await expect(mini.locator('.mini-player-open')).toHaveAttribute(
      'aria-label',
      'Ouvrir le lecteur complet : Traversée',
    );

    const tabBar = page.locator('ion-tab-bar');
    await expect(tabBar).toBeVisible();
    await expect(page.locator('ion-tab-button')).toHaveCount(5);
    const miniRect = await getRect(mini);
    const tabBarRect = await getRect(tabBar);
    await assertInsideViewport(page, mini, 'Mini-lecteur');
    expect(rectsOverlap(miniRect, tabBarRect), 'mini-lecteur au-dessus de la barre').toBe(false);
    expect(miniRect.bottom, 'mini-lecteur collé au-dessus de la barre').toBeLessThanOrEqual(
      tabBarRect.y + 2,
    );

    const stageRect = await getRect(page.locator('.map-stage'));
    const canvasRect = await getRect(page.locator('canvas.maplibregl-canvas'));
    expect(rectsOverlap(miniRect, stageRect), 'mini-lecteur hors de la carte').toBe(false);
    expect(canvasRect.height, 'canvas ajusté à la zone carte').toBeGreaterThanOrEqual(
      stageRect.height - 2,
    );
    expect(canvasRect.width, 'canvas ajusté à la zone carte').toBeGreaterThanOrEqual(
      stageRect.width - 2,
    );
    const dock = page.locator('.map-dock');
    const search = page.locator('.search-capsule');
    await expect(dock).toBeVisible();
    await expect(search).toBeVisible();
    expect(rectsOverlap(miniRect, await getRect(dock)), 'mini-lecteur et dock séparés').toBe(false);
    expect(
      rectsOverlap(miniRect, await getRect(search)),
      'mini-lecteur et recherche séparés',
    ).toBe(false);

    await page.locator('.mini-player-btn--primary').click();
    await expect(mini.locator('.mini-player-btn--primary')).toHaveAttribute(
      'aria-label',
      'Mettre en pause',
    );
    await page.locator('.mini-player-btn--primary').click();
    await expect(mini.locator('.mini-player-btn--primary')).toHaveAttribute('aria-label', 'Lire');
    await page.locator('.mini-player-open').click();
    await expect(sheet).toBeVisible();
    await expect(page.locator('.music-now-title')).toHaveText('Traversée');
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-music-mini-player.png`,
    });
    await page.locator('.music-close-btn').click();

    // Le mini-lecteur reste présent sur les autres onglets, sans 6e onglet.
    await page.locator('ion-tab-button', { hasText: 'Profil' }).click();
    await expect(page).toHaveURL(/\/tabs\/profil$/);
    await expect(mini).toBeVisible();
    await expect(page.locator('ion-tab-button')).toHaveCount(5);
    await page.locator('ion-tab-button', { hasText: 'Carte' }).click();
    await expect(page.locator('.fr-map-canvas')).toBeVisible();
    await expect(mini).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('restaure la bibliothèque et la position après rechargement puis efface en deux temps', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/tabs/carte');
    await page.locator('.music-hud-btn').click();
    await page.locator('[data-testid="music-file-input"]').setInputFiles([
      MUSIC_BALADE,
      MUSIC_TRAVERSEE,
    ]);
    await expect(page.locator('.music-import-notice')).toContainText('2 morceau(x) importé(s).');
    await expect(page.locator('.music-now-title')).toHaveText('Balade nocturne');

    await page.locator('.music-ctrl-btn--play').click();
    await expect(page.locator('.music-ctrl-btn--play')).toHaveAttribute(
      'aria-label',
      'Mettre en pause',
    );
    // Mettre en pause avant de positionner la lecture à 3 s : la position
    // enregistrée reste ainsi exactement à 3 s, sans dérive liée à la latence
    // du clic de pause pendant la lecture.
    await page.locator('.music-ctrl-btn--play').click();
    await expect(page.locator('.music-ctrl-btn--play')).toHaveAttribute('aria-label', 'Lire');
    await page.locator('.music-seek').evaluate((element: HTMLInputElement) => {
      element.value = '3';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('logposemap.music.session.v1')),
      )
      .not.toBeNull();
    const savedPosition = await page.evaluate(() => {
      const raw = window.localStorage.getItem('logposemap.music.session.v1');
      return raw ? (JSON.parse(raw) as { state?: { positionSeconds?: number } }).state?.positionSeconds : null;
    });
    expect(savedPosition).toBeGreaterThanOrEqual(2.9);
    expect(savedPosition).toBeLessThanOrEqual(3.1);
    await page.locator('.music-close-btn').click();
    await expect(page.locator('.mini-player-title')).toHaveText('Balade nocturne');

    await page.reload();
    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expect(mini.locator('.mini-player-title')).toHaveText('Balade nocturne');
    await expect(mini.locator('.mini-player-artist')).toHaveText('Artiste test');
    await expect(mini.locator('.mini-player-progress')).not.toHaveAttribute('aria-valuenow', '0');
    await expect(mini.locator('.mini-player-btn--primary')).toHaveAttribute('aria-label', 'Lire');

    await mini.locator('.mini-player-open').click();
    const sheet = page.locator('.music-player-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('.music-track-item')).toHaveCount(2);
    await expect(page.locator('.music-now-title')).toHaveText('Balade nocturne');
    const restoredSeek = page.locator('.music-seek');
    await expect.poll(async () => Number(await restoredSeek.inputValue())).toBeGreaterThan(2.8);
    await expect.poll(async () => Number(await restoredSeek.inputValue())).toBeLessThan(3.3);
    await expect(page.locator('.music-time').last()).toBeVisible();
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-music-persisted.png`,
    });

    await page.locator('.music-clear-btn').click();
    const confirm = page.locator('.music-clear-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm).toHaveAttribute('role', 'alertdialog');
    await confirm.locator('.music-clear-cancel').click();
    await expect(confirm).toHaveCount(0);
    await expect(page.locator('.music-track-item')).toHaveCount(2);

    await page.locator('.music-clear-btn').click();
    await page.locator('.music-clear-confirm-btn').click();
    await expect(page.locator('.music-empty')).toContainText('Aucun morceau importé');
    await expect(page.locator('.music-track-item')).toHaveCount(0);
    await expect(page.locator('.music-library-count')).toContainText('0 morceau(x)');
    await page.locator('.music-close-btn').click();
    await expect(mini).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const raw = window.localStorage.getItem('logposemap.music.session.v1');
          if (!raw) return true;
          const parsed = JSON.parse(raw) as { state?: { currentTrackId?: string | null } };
          return parsed.state?.currentTrackId === null;
        }),
      )
      .toBe(true);

    await page.reload();
    await expect(page.locator('.fr-map-canvas')).toBeVisible();
    await expect(page.locator('.mini-player')).toHaveCount(0);
    await page.locator('.music-hud-btn').click();
    await expect(page.locator('.music-empty')).toContainText('Aucun morceau importé');
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('atténue la musique pendant une annonce vocale puis rétablit le volume', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await installNavigationMocks(page);
    await mockGeocodingResults(page);
    await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');

    await page.locator('.music-hud-btn').click();
    await page.locator('[data-testid="music-file-input"]').setInputFiles([MUSIC_BALADE]);
    await expect(page.locator('.music-now-title')).toHaveText('Balade nocturne');
    const repeatButton = page.locator('.music-ctrl-btn[aria-label^="Répétition"]');
    await repeatButton.click();
    await repeatButton.click();
    await expect(repeatButton).toHaveAttribute('aria-label', 'Répétition : Répéter le morceau');
    await page.locator('.music-ctrl-btn--play').click();
    await expect(page.locator('.music-ctrl-btn--play')).toHaveAttribute(
      'aria-label',
      'Mettre en pause',
    );
    await page.locator('.music-close-btn').click();

    const planner = await openRoutePlannerFromLyon(page);
    await planner.locator('.route-origin-btn').click();
    await expect(planner.locator('.route-option')).toHaveCount(3);
    await planner.locator('.route-simulate-btn').click();
    await expect(page.locator('.nav-instruction-anchor')).toBeVisible();

    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAttribute('data-ducking', 'true');
    await expect(mini.locator('.mini-player-ducking')).toBeVisible();
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-music-ducking.png`,
    });

    // La synthèse vocale mockée n'émet pas `onend` : le minuteur de secours
    // rétablit le volume après l'annonce.
    await expect
      .poll(async () => mini.getAttribute('data-ducking'), { timeout: 15_000 })
      .toBe('false');
    await expect(mini.locator('.mini-player-ducking')).toHaveCount(0);
    await expect(mini.locator('.mini-player-btn--primary')).toHaveAttribute(
      'aria-label',
      'Mettre en pause',
    );

    await page.locator('.nav-dial-toggle').click();
    await page.locator('.nav-stop-btn').click();
    await expect(page.locator('.nav-instruction-anchor')).toHaveCount(0);
    await expect(page.locator('.top-hud')).toBeVisible();
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAttribute('data-ducking', 'false');
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('garde les textes longs et la liste des morceaux dans la largeur mobile sans scroll horizontal', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/tabs/carte');
    await page.locator('.music-hud-btn').click();
    await page.locator('[data-testid="music-file-input"]').setInputFiles([
      MUSIC_LONG,
      MUSIC_BALADE,
      MUSIC_TRAVERSEE,
    ]);
    await expect(page.locator('.music-import-notice')).toContainText('3 morceau(x) importé(s).');
    await expect(page.locator('.music-track-item')).toHaveCount(3);
    expect(await page.locator('.music-track-title').allTextContents()).toEqual([
      'Balade nocturne',
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
      'Traversée',
    ]);
    await expect(page.locator('.music-now-title')).toHaveText(
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
    );

    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const overflows = await page.evaluate(() => {
        const measure = (selector: string) => {
          const element = document.querySelector<HTMLElement>(selector);
          if (!element) return null;
          return element.scrollWidth - element.clientWidth;
        };
        const trackOverflows = Array.from(
          document.querySelectorAll<HTMLElement>('.music-track-item'),
        ).map(item => item.scrollWidth - item.clientWidth);
        const title = document.querySelector<HTMLElement>('.music-track-title');
        const titleStyle = title ? getComputedStyle(title) : null;
        return {
          document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          sheet: measure('.music-player-sheet'),
          scroll: measure('.music-scroll'),
          library: measure('.music-library'),
          nowPlaying: measure('.music-now-playing'),
          list: measure('.music-track-list'),
          trackOverflows,
          titleWhiteSpace: titleStyle?.whiteSpace ?? null,
          titleTextOverflow: titleStyle?.textOverflow ?? null,
        };
      });
      expect(overflows.document, `document sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      expect(overflows.sheet, `modale sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      expect(overflows.scroll, `.music-scroll sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      expect(overflows.library, `bibliothèque sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      expect(overflows.nowPlaying, `lecture sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      expect(overflows.list, `liste sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      for (const trackOverflow of overflows.trackOverflows) {
        expect(trackOverflow, `morceau sans scroll horizontal à ${width}px`).toBeLessThanOrEqual(1);
      }
      expect(overflows.titleWhiteSpace).toBe('normal');
      expect(overflows.titleTextOverflow).not.toBe('ellipsis');

      const controls = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            '.music-track-duration, .music-track-delete, .music-search-field, .music-sort, .music-clear-btn, .music-import-btn',
          ),
        ).map(element => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width };
        }),
      );
      for (const control of controls) {
        expect(control.left, `contrôle à gauche à ${width}px`).toBeGreaterThanOrEqual(-1);
        expect(control.right, `contrôle à droite à ${width}px`).toBeLessThanOrEqual(width + 1);
        expect(control.width, `contrôle visible à ${width}px`).toBeGreaterThan(0);
      }

      if (width === 390 && testInfo.project.name === 'mobile') {
        await page.screenshot({
          path: `e2e/screenshots/${testInfo.project.name}-music-long-text.png`,
        });
      }
    }

    await page.locator('.music-close-btn').click();
    const mini = page.locator('.mini-player');
    await expect(mini).toBeVisible();
    await expect(mini.locator('.mini-player-title')).toHaveText(
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
    );
    const miniOverflow = await page.evaluate(() => {
      const miniElement = document.querySelector<HTMLElement>('.mini-player');
      const title = document.querySelector<HTMLElement>('.mini-player-title');
      const titleStyle = title ? getComputedStyle(title) : null;
      return {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        mini: miniElement ? miniElement.scrollWidth - miniElement.clientWidth : 0,
        titleWhiteSpace: titleStyle?.whiteSpace ?? null,
        titleTextOverflow: titleStyle?.textOverflow ?? null,
      };
    });
    expect(miniOverflow.document).toBeLessThanOrEqual(1);
    expect(miniOverflow.mini).toBeLessThanOrEqual(1);
    expect(miniOverflow.titleWhiteSpace).toBe('normal');
    expect(miniOverflow.titleTextOverflow).not.toBe('ellipsis');
    await expect(page.locator('ion-tab-button')).toHaveCount(5);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.locator('.mini-player')).toBeVisible();
    await page.locator('.mini-player-open').click();
    await expect(page.locator('.music-track-item')).toHaveCount(3);
    expect(await page.locator('.music-track-title').allTextContents()).toEqual([
      'Balade nocturne',
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
      'Traversée',
    ]);
    await expect(page.locator('.music-track-item--current .music-track-title')).toHaveText(
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious',
    );
    await expect(page.locator('.music-track-duration')).toHaveCount(3);
    await expect(page.locator('.music-track-delete')).toHaveCount(3);
    const postReloadOverflow = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scroll:
        (document.querySelector<HTMLElement>('.music-scroll')?.scrollWidth ?? 0) -
        (document.querySelector<HTMLElement>('.music-scroll')?.clientWidth ?? 0),
    }));
    expect(postReloadOverflow.document).toBeLessThanOrEqual(1);
    expect(postReloadOverflow.scroll).toBeLessThanOrEqual(1);
    await expect(page.locator('.music-empty')).toHaveCount(0);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('recherche les stations-service autour du GPS, affiche les repères sur la carte, filtre par rayon et texte puis propose l’itinéraire', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    await page.addInitScript(position => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            ok({
              coords: { latitude: position.lat, longitude: position.lon, accuracy: 12 },
            } as GeolocationPosition);
          },
        },
      });
    }, LYON_POSITION);

    const requests = await mockStationGeocoding(page, EXPLORE_STATIONS);
    await mockRoutingSuccess(page);

    await page.goto('/tabs/explorer');
    await expect(page.getByRole('heading', { name: 'Explorer les lieux' })).toBeVisible();
    await expect(page.locator('.category-chip')).toHaveCount(0);
    await expect(page.getByText('Premier jalon')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Utiliser ma position' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Autour de la carte' })).toBeVisible();
    expect(requests, 'aucune requête sans action explicite').toHaveLength(0);
    await expect(page.locator('.fr-poi-marker')).toHaveCount(0);

    await page.getByRole('button', { name: 'Utiliser ma position' }).click();

    // Les résultats sont publiés comme repères et la carte s’ouvre directement.
    await expect(page).toHaveURL(/\/tabs\/carte$/);
    const markers = page.locator('.fr-poi-marker');
    const nearMarker = page.locator('.fr-poi-marker[data-poi-id="photon:N:100"]');
    const midMarker = page.locator('.fr-poi-marker[data-poi-id="photon:N:200"]');
    const poiBanner = page.locator('.poi-results-banner');
    await expect(markers).toHaveCount(2);
    await expect(nearMarker).toBeVisible();
    await expect(midMarker).toBeVisible();
    await expect(nearMarker).toHaveAttribute(
      'aria-label',
      'Station service du Parc, à 27 m. Préparer l’itinéraire',
    );
    await expect(midMarker).toHaveAttribute(
      'aria-label',
      'Station service Total Access, à 1,9 km. Préparer l’itinéraire',
    );
    await expect(nearMarker).toHaveAttribute('aria-pressed', 'false');
    await expect(poiBanner).toBeVisible();
    await expect(poiBanner).toContainText('2 stations-service trouvées');
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.get('q')).toBe('station service');
    expect(requests[0].searchParams.get('limit')).toBe('10');
    expect(requests[0].searchParams.get('lang')).toBe('fr');
    expect(requests[0].searchParams.get('lat')).toBe('45.764');
    expect(requests[0].searchParams.get('lon')).toBe('4.8357');
    await expect(page.locator('.origin-badge')).toContainText('Autour de ma position');

    // Laisser la transition d’onglet Ionic et le cadrage de la carte se stabiliser.
    await expect
      .poll(async () => (await getRect(poiBanner)).right, { timeout: 5000 })
      .toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
    await expect(page.locator('.map-stage')).toHaveAttribute('data-poi-fitted', 'true');
    await page.waitForTimeout(900);
    const nearRect = await getRect(nearMarker);
    const midRect = await getRect(midMarker);
    expect(Math.hypot(nearRect.x - midRect.x, nearRect.y - midRect.y)).toBeGreaterThan(20);
    await assertInsideViewport(page, nearMarker, 'Repère station proche');
    await assertInsideViewport(page, midMarker, 'Repère station éloignée');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'aucun scroll horizontal').toBeLessThanOrEqual(1);
    await assertNoHorizontalOverflow(page, poiBanner, 'Bandeau stations-service');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore-results.png` });

    // Un clic sur un repère sélectionne la station et propose l’itinéraire.
    await nearMarker.click();
    const nearSheet = page.locator('.place-sheet');
    await expect(nearSheet).toBeVisible();
    await expect(nearSheet).toContainText('Station service du Parc');
    await expect(nearSheet).toContainText('Lyon, France');
    await expect(nearSheet).toContainText('Station-service');
    await expect(nearMarker).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.route-planner')).toHaveCount(0);
    await nearSheet.getByRole('button', { name: 'Retirer le repère' }).click();
    await expect(page.locator('.place-sheet')).toHaveCount(0);
    await expect(nearMarker).toHaveAttribute('aria-pressed', 'false');

    // Changer de rayon filtre côté client sans nouvelle requête réseau.
    await page.locator('ion-tab-button', { hasText: 'Explorer' }).click();
    await expect(page.getByRole('heading', { name: 'Explorer les lieux' })).toBeVisible();
    await expect(page.locator('.explore-count')).toHaveText('2 stations-service trouvées');
    await page.locator('#explore-radius-select').selectOption('20');
    await expect(page.locator('.explore-count')).toHaveText('3 stations-service trouvées');
    expect(requests, 'rayon sans requête réseau').toHaveLength(1);
    await page.getByRole('button', { name: 'Afficher sur la carte' }).click();
    await expect(page).toHaveURL(/\/tabs\/carte$/);
    await expect(markers).toHaveCount(3);
    const farMarker = page.locator('.fr-poi-marker[data-poi-id="photon:N:400"]');
    await expect(farMarker).toBeVisible();
    await expect(poiBanner).toContainText('3 stations-service trouvées');

    // La recherche texte relance après anti-rebond puis revient sur la carte.
    await page.locator('ion-tab-button', { hasText: 'Explorer' }).click();
    await expect(page.locator('#explore-search-input')).toBeVisible();
    await page.locator('#explore-search-input').fill('leclerc');
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1].searchParams.get('q')).toBe('station service leclerc');
    await expect(page).toHaveURL(/\/tabs\/carte$/);
    await expect(markers).toHaveCount(1);
    await expect(farMarker).toBeVisible();
    await expect(farMarker).toHaveAttribute('aria-pressed', 'false');
    await expect(poiBanner).toContainText('1 station-service trouvée');

    await farMarker.click();
    const selectionSheet = page.locator('.place-sheet');
    await expect(selectionSheet).toBeVisible();
    await expect(selectionSheet).toContainText('Station service E. Leclerc');
    await expect(farMarker).toHaveAttribute('aria-pressed', 'true');
    await selectionSheet.getByRole('button', { name: 'Calculer l’itinéraire' }).click();
    const planner = page.locator('.route-planner');
    await expect(planner).toBeVisible();
    await expect(planner).toContainText('Station service E. Leclerc');
    // Laisser la transition d’onglet Ionic se terminer avant de mesurer les overlays.
    await expect
      .poll(async () => (await getRect(planner)).right, { timeout: 5000 })
      .toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
    await assertRouteOverlays(page, testInfo);
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore-route.png` });
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('refuse le GPS dans Explorer, propose le repli autour de la carte et sélectionne une station au nom long sur la carte', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: PositionCallback, err: PositionErrorCallback) => {
            err({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
          },
        },
      });
    });

    const longStation: MockStation = {
      id: 'photon:N:500',
      label:
        'Station-service Intermarché Supercalifragilisticexpialidocious SansAucunEspace',
      subtitle: '12 boulevard de la Longue Adresse, Lyon, France',
      lat: 45.775,
      lon: 4.845,
      type: 'house',
    };
    const requests = await mockStationGeocoding(page, [longStation, ...EXPLORE_STATIONS.slice(0, 2)]);

    await page.goto('/tabs/explorer');
    await page.getByRole('button', { name: 'Utiliser ma position' }).click();

    const warning = page.locator('.explore-gps-warning');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('Autorisation de localisation refusée');
    await expect(page.locator('.fr-poi-marker')).toHaveCount(0);
    expect(requests, 'aucune requête après refus GPS').toHaveLength(0);
    await expect(page).toHaveURL(/\/tabs\/explorer$/);

    await page.getByRole('button', { name: 'Autour de la carte' }).click();
    await expect(page).toHaveURL(/\/tabs\/carte$/);
    const markers = page.locator('.fr-poi-marker');
    await expect(markers).toHaveCount(3);
    const longMarker = page.locator('.fr-poi-marker[data-poi-id="photon:N:500"]');
    await expect(longMarker).toBeVisible();
    await expect(longMarker).toHaveAttribute(
      'aria-label',
      /Station-service Intermarché Supercalifragilisticexpialidocious SansAucunEspace, à /,
    );
    const poiBanner = page.locator('.poi-results-banner');
    await expect(poiBanner).toContainText('3 stations-service trouvées');
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.get('lat')).toBe('45.764');
    expect(requests[0].searchParams.get('lon')).toBe('4.8357');
    await expect(page.locator('.origin-badge')).toContainText('Autour du centre de la carte');
    await expect(page.locator('.explore-gps-warning')).toHaveCount(0);

    await expect
      .poll(async () => (await getRect(poiBanner)).right, { timeout: 5000 })
      .toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) + 1);
    await expect(page.locator('.map-stage')).toHaveAttribute('data-poi-fitted', 'true');
    await page.waitForTimeout(900);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'aucun scroll horizontal avec un nom long').toBeLessThanOrEqual(1);
    await assertNoHorizontalOverflow(page, poiBanner, 'Bandeau stations-service');

    await longMarker.click();
    const sheet = page.locator('.place-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(
      'Station-service Intermarché Supercalifragilisticexpialidocious SansAucunEspace',
    );
    await expect(sheet).toContainText('12 boulevard de la Longue Adresse');
    await expect(longMarker).toHaveAttribute('aria-pressed', 'true');
    await assertInsideViewport(page, sheet, 'Fiche station-service nom long');
    await assertNoHorizontalOverflow(page, sheet, 'Fiche station-service nom long');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore-selection.png` });

    await poiBanner.getByRole('button', { name: 'Effacer les stations-service affichées sur la carte' }).click();
    await expect(page.locator('.fr-poi-marker')).toHaveCount(0);
    await expect(poiBanner).toHaveCount(0);
    await expect(page.locator('.place-sheet')).toHaveCount(0);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche l’erreur de recherche dans Explorer, réessaie, gère le vide et le mode hors ligne', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    await page.addInitScript(position => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            ok({
              coords: { latitude: position.lat, longitude: position.lon, accuracy: 12 },
            } as GeolocationPosition);
          },
        },
      });
    }, LYON_POSITION);

    const requests: URL[] = [];
    let attempt = 0;
    await page.route('**/api/geocoding/search**', route => {
      requests.push(new URL(route.request().url()));
      attempt += 1;
      if (attempt === 1) {
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Service indisponible' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ results: [] }),
      });
    });

    await page.goto('/tabs/explorer');
    await page.getByRole('button', { name: 'Utiliser ma position' }).click();

    const error = page.locator('.explore-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText(
      'Le service de recherche de lieux est temporairement indisponible.',
    );
    await assertInsideViewport(page, error, 'Erreur de recherche');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore-error.png` });

    await error.getByRole('button', { name: 'Réessayer' }).click();
    const empty = page.locator('.explore-empty');
    await expect(empty).toBeVisible();
    await expect(empty).toContainText('Aucune station-service trouvée dans un rayon de 10 km.');
    await assertInsideViewport(page, empty, 'État vide');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-explore-empty.png` });

    await empty.getByRole('button', { name: 'Élargir à 50 km' }).click();
    await expect(empty).toContainText('Aucune station-service trouvée dans un rayon de 50 km.');
    await expect(page.locator('#explore-radius-select')).toHaveValue('50');

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    const offline = page.locator('.explore-offline');
    await expect(offline).toBeVisible();
    await expect(offline).toContainText('la recherche de stations-service est indisponible');
    await expect(page.locator('#explore-search-input')).toBeEnabled();
    await expect(page.locator('#explore-radius-select')).toBeEnabled();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'aucun scroll horizontal hors ligne').toBeLessThanOrEqual(1);

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    });
    await expect(offline).toHaveCount(0);
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('affiche la précision GNSS, maintient 0 km/h à l’arrêt et alerte si signal faible', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const geoState = await readGeoMock(page);
    expect(geoState.watchOptions.at(-1), 'suivi GPS sans reprise de cache').toMatchObject({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });

    const from = parseCoords(requests[0]);
    const now = Date.now();

    // Signal excellent et véhicule immobile avec faible bruit GPS -> 0 km/h stable.
    await emitGeo(page, {
      ...from,
      accuracy: 4,
      speed: 0.2,
      speedAccuracy: 0.3,
      timestamp: now,
    });
    await expect(page.locator('.nav-speed')).toHaveAttribute('data-gnss-quality', 'excellent');
    await expect(page.locator('.nav-speed')).toContainText('0');
    await expect(page.locator('.nav-gnss-poor')).toHaveCount(0);

    await page.locator('.nav-dial-toggle').click();
    const gnssDetail = page.locator('.nav-gnss-detail');
    await expect(gnssDetail).toBeVisible();
    await expect(gnssDetail).toContainText('Excellente');
    await expect(gnssDetail).toContainText('±4 m');
    await expect(gnssDetail).toContainText('GNSS Doppler');
    await expect(gnssDetail).toContainText('À l’arrêt');
    await assertInsideViewport(page, page.locator('.nav-dial-panel'), 'Détails speed-dial GNSS');
    await assertNoHorizontalOverflow(page, page.locator('.nav-dial-panel'), 'Détails speed-dial GNSS');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-navigation-gnss.png` });

    // Outlier précis isolé (~100 m latéralement, sous le garde-fou amont 500 m/s) :
    // le filtre robuste le rejette, la progression et l'itinéraire ne bougent pas.
    const remainingBefore = await page.locator('.nav-remaining-distance').textContent();
    await emitGeo(page, {
      lat: from.lat,
      lon: from.lon + 0.0012,
      accuracy: 5,
      speed: null,
      timestamp: now + 1500,
    });
    await expect(page.locator('.nav-remaining-distance')).toHaveText(remainingBefore ?? '');
    await expect(page.locator('.nav-speed')).toHaveAttribute('data-gnss-quality', 'excellent');
    await expect.poll(() => requests.length, 'aucun recalcul sur un outlier isolé').toBe(1);

    // Retour sur la trajectoire puis signal GNSS faible (> 35 m) : la qualité
    // reste celle du capteur (brute), la notice affiche la précision brute et
    // le détail la précision filtrée, nettement plus faible que 58 m.
    await emitGeo(page, {
      lat: from.lat + 0.00001,
      lon: from.lon,
      accuracy: 58,
      speed: null,
      timestamp: now + 3000,
    });
    await expect(page.locator('.nav-speed')).toHaveAttribute('data-gnss-quality', 'poor');
    const poorNotice = page.locator('.nav-gnss-poor');
    await expect(poorNotice).toBeVisible();
    await expect(poorNotice).toContainText('Précision GNSS faible');
    await expect(poorNotice).toContainText('±58 m');
    await expect(gnssDetail).toContainText('Faible');
    const filteredAccuracyText = await gnssDetail.locator('.nav-gnss-accuracy').textContent();
    expect(filteredAccuracyText).toMatch(/^±\d+ m$/);
    const filteredAccuracy = Number.parseInt(filteredAccuracyText?.replace(/\D/g, '') ?? '', 10);
    expect(filteredAccuracy).toBeGreaterThan(0);
    expect(filteredAccuracy).toBeLessThan(58);
    await assertInsideViewport(page, poorNotice, 'Notice GNSS faible');
    await page.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-navigation-gnss-poor.png` });

    // Un relevé Doppler précis rétablit immédiatement qualité, vitesse et
    // masque la notice de dégradation.
    await emitGeo(page, {
      lat: from.lat + 0.00001,
      lon: from.lon,
      accuracy: 4,
      speed: 10,
      speedAccuracy: 0.3,
      timestamp: now + 4500,
    });
    await expect(page.locator('.nav-speed')).toHaveAttribute('data-gnss-quality', 'excellent');
    await expect(page.locator('.nav-speed')).toContainText('36');
    await expect(page.locator('.nav-gnss-poor')).toHaveCount(0);

    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });

  test('guidage moderne : portions parcourue/restante, cinq marqueurs, perspective 2D/3D et voie conseillée', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const startPosition = { lat: 45.764, lon: 4.842 };
    await installNavigationMocks(page, { initialPosition: startPosition });
    await mockGeocodingResults(page);
    const requests = await mockRoutingSuccess(page);
    await page.goto('/tabs/carte');
    await page.locator('button[aria-label="Me localiser"]').click();
    await expect(page.locator('.fr-user-marker')).toBeVisible();

    const planner = await openRoutePlannerFromLyon(page);
    await expect.poll(() => requests.length).toBe(1);
    await planner.locator('.route-start-btn').click();
    await assertNavigationOverlaysHidden(page);

    const from = parseCoords(requests[0]);
    const mid = primaryMidpoint(from, DESTINATION_LYON);
    const routePoints = [from, mid, DESTINATION_LYON];
    const routeHeading = bearingDegrees(from, mid);
    const base = Date.now();

    // Indicateur de suivi local et voies recommandées.
    const localBadge = page.locator('.nav-local-processing');
    await expect(localBadge).toBeVisible();
    await expect(localBadge).toHaveText('Suivi local');
    await expect(localBadge).toHaveAttribute('role', 'note');
    await expect(localBadge).toHaveAttribute(
      'title',
      'Position et progression calculées sur cet appareil',
    );

    const mapCanvas = page.locator('.fr-map-canvas');
    await emitGeo(page, {
      ...from,
      heading: routeHeading,
      speed: 12.5,
      timestamp: base,
    });
    await expect(page.locator('.fr-user-marker--navigating')).toBeVisible();
    const activeLane = page.locator('.nav-lanes .nav-lane').nth(1);
    await expect(activeLane).toHaveClass(/active/);
    await expect(activeLane).toHaveAttribute('aria-label', 'À droite, voie conseillée');
    await expect(activeLane).toHaveAttribute('title', 'À droite, voie conseillée');

    // Avance de 250 m sur le premier segment : la portion parcourue apparaît
    // distinctement de la portion restante.
    const advanced = pointAlongRoute(routePoints, 250);
    await emitGeo(page, {
      ...advanced,
      heading: routeHeading,
      speed: 12.5,
      timestamp: base + 1000,
    });
    await emitGeo(page, {
      ...advanced,
      heading: routeHeading,
      speed: 12.5,
      timestamp: base + 2000,
    });
    await expect(mapCanvas).toHaveAttribute('data-navigation-portions', 'traveled-and-remaining');
    await expect
      .poll(async () => Number(await mapCanvas.getAttribute('data-map-pitch')))
      .toBeGreaterThan(40);

    // Le speed-dial expose les cinq marqueurs, tous rendus par un SVG local.
    await page.locator('.nav-dial-toggle').click();
    const markerSelect = page.locator('.nav-presentation-field select');
    await expect(markerSelect).toHaveAttribute('aria-label', 'Style du marqueur');
    expect(
      (await markerSelect.boundingBox())?.width ?? 0,
      'sélecteur de marqueur lisible et non tronqué',
    ).toBeGreaterThanOrEqual(120);
    const markerStyles = [
      ['classic', 'Classique'],
      ['car', 'Voiture'],
      ['motorcycle', 'Moto'],
      ['cyclist', 'Cycliste'],
      ['pedestrian', 'Piéton'],
    ] as const;
    for (const [value, label] of markerStyles) {
      await markerSelect.selectOption(value);
      const marker = page.locator('.fr-user-marker--navigating');
      await expect(marker).toHaveAttribute('data-marker-style', value);
      await expect(marker).toHaveAttribute('aria-label', label);
      await expect(marker.locator('.fr-user-marker-arrow svg')).toHaveCount(1);
    }
    await markerSelect.selectOption('motorcycle');
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.localStorage.getItem('logposemap.navigation.presentation.v1'),
        ),
      )
      .toContain('"markerStyle":"motorcycle"');

    // Bascule 2D/perspective : le pitch tombe à zéro en 2D et revient en
    // perspective à la vitesse courante.
    const perspectiveToggle = page.locator('.nav-perspective-toggle');
    await expect(perspectiveToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(perspectiveToggle).toHaveText('Perspective 3D');
    await expect(perspectiveToggle).toHaveAttribute('aria-label', 'Passer en vue 2D');
    await emitGeo(page, {
      ...advanced,
      heading: routeHeading,
      speed: 12.5,
      timestamp: Date.now(),
    });
    await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
    await page.waitForTimeout(2800);
    await assertNavigationLayout(page, { dialOpen: true });
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-guidance.png`,
    });

    await perspectiveToggle.click();
    await expect(perspectiveToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(perspectiveToggle).toHaveText('Vue 2D');
    await expect(perspectiveToggle).toHaveAttribute('aria-label', 'Activer la perspective 3D');
    await expect.poll(() => mapCanvas.getAttribute('data-map-pitch')).toBe('0');
    await emitGeo(page, {
      ...advanced,
      heading: routeHeading,
      speed: 12.5,
      timestamp: Date.now(),
    });
    await assertNavigationLayout(page, { dialOpen: true });
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.project.name}-navigation-guidance-2d.png`,
    });

    await perspectiveToggle.click();
    await expect(perspectiveToggle).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => Number(await mapCanvas.getAttribute('data-map-pitch')))
      .toBeGreaterThan(40);

    expect(pageErrors, 'aucune erreur JS non capturée').toEqual([]);
  });
});
