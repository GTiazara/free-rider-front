import { expect, test, type Locator, type Page } from '@playwright/test';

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

test.describe('LogPoseMap 0.1.0 — Non-régression E2E & affichage', () => {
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
    await expect(visibleVersion).toContainText('v0.1.0');
    await expect(visibleVersion).toHaveAttribute('title', 'Version 0.1.0');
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
});
