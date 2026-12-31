import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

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

async function assertInsideViewport(page: Page, locator: Locator, label: string) {
  const vp = page.viewportSize()!;
  const rect = await getRect(locator);
  expect(rect.x, `${label} x >= 0`).toBeGreaterThanOrEqual(-1);
  expect(rect.y, `${label} y >= 0`).toBeGreaterThanOrEqual(-1);
  expect(rect.right, `${label} right <= viewport`).toBeLessThanOrEqual(vp.width + 1);
  expect(rect.bottom, `${label} bottom <= viewport`).toBeLessThanOrEqual(vp.height + 1);
}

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

function buildMockRoutes(profile: string, from: MockCoords, to: MockCoords) {
  const primaryMid = {
    lat: (from.lat + to.lat) / 2 + 0.004,
    lon: (from.lon + to.lon) / 2 - 0.004,
  };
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
    },
    {
      id: 'alternate-1',
      profile,
      distanceMeters: 10566,
      durationSeconds: 1430,
      geometry: [from, alternateMid, to],
    },
    {
      id: 'alternate-2',
      profile,
      distanceMeters: 12000,
      durationSeconds: 1500,
      geometry: [from, alternateTwoMid, to],
    },
  ];
}

function parseCoords(url: URL): MockCoords {
  return {
    lat: Number(url.searchParams.get('fromLat')),
    lon: Number(url.searchParams.get('fromLon')),
  };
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

test.describe('LogPoseMap 0.2.0 — Non-régression E2E & affichage', () => {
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
    await expect(visibleVersion).toContainText('v0.2.0');
    await expect(visibleVersion).toHaveAttribute('title', 'Version 0.2.0');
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
    expect(requests, 'aucun calcul avant « Partir d’ici »').toHaveLength(0);

    await planner.locator('.route-origin-btn').click();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get('avoidHighways')).toBe('false');
    expect(requests[0].searchParams.get('avoidTolls')).toBe('false');
    expect(requests[0].searchParams.get('avoidFerries')).toBe('false');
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
    await expect(avoidButtons).toHaveCount(1);
    await expect(avoidButtons.nth(0)).toHaveText('Bacs');

    await planner.locator('.route-profile-btn', { hasText: 'Voiture' }).click();
    await expect.poll(() => requests.length).toBe(7);
    expect(requests[6].searchParams.get('profile')).toBe('car');
    expect(requests[6].searchParams.get('avoidHighways')).toBe('true');
    expect(requests[6].searchParams.get('avoidTolls')).toBe('true');
    expect(requests[6].searchParams.get('avoidFerries')).toBe('true');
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
    await page.waitForTimeout(1000);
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
        await new Promise(resolve => setTimeout(resolve, 700));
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
});
