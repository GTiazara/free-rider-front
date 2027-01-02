import { describe, expect, it } from 'vitest';
import {
  computeNavigationCameraPadding,
  computeSmoothingDurationMs,
  createNavigationPose,
  DEFAULT_NAVIGATION_ZOOM,
  DEFAULT_SMOOTHING_DURATION_MS,
  easeOutCubic,
  interpolateCoords,
  interpolateHeading,
  interpolateNavigationPose,
  MAX_NAVIGATION_ZOOM,
  MAX_SMOOTHING_DURATION_MS,
  MIN_NAVIGATION_ZOOM,
  MIN_SMOOTHING_DURATION_MS,
  NAVIGATION_MARKER_SCREEN_RATIO,
  navigationZoomForSpeed,
  resolveMarkerRotation,
  shortestHeadingDelta,
} from './navigationSmoothing';

describe('lissage de navigation', () => {
  it('calcule le plus court écart de cap, y compris autour de 0°/360°', () => {
    expect(shortestHeadingDelta(350, 10)).toBe(20);
    expect(shortestHeadingDelta(10, 350)).toBe(-20);
    expect(shortestHeadingDelta(359, 1)).toBe(2);
    expect(shortestHeadingDelta(0, 180)).toBe(180);
    expect(shortestHeadingDelta(180, 0)).toBe(180);
    expect(shortestHeadingDelta(90, 90)).toBe(0);
    expect(shortestHeadingDelta(-10, 10)).toBe(20);
    expect(shortestHeadingDelta(0, 720 + 45)).toBe(45);
  });

  it('interpole les caps sans faire un tour complet et borne la progression', () => {
    expect(interpolateHeading(350, 10, 0)).toBe(350);
    expect(interpolateHeading(350, 10, 0.25)).toBe(355);
    expect(interpolateHeading(350, 10, 0.5)).toBe(0);
    expect(interpolateHeading(350, 10, 0.75)).toBe(5);
    expect(interpolateHeading(350, 10, 1)).toBe(10);
    expect(interpolateHeading(350, 10, -2)).toBe(350);
    expect(interpolateHeading(350, 10, 5)).toBe(10);
    expect(interpolateHeading(10, 350, 0.5)).toBe(0);
  });

  it('oriente la flèche relativement à la rotation de la carte, pas en cap absolu', () => {
    // Carte « cap en haut » : bearing = heading → la flèche pointe vers le haut.
    expect(resolveMarkerRotation(0, 0)).toBe(0);
    expect(resolveMarkerRotation(90, 90)).toBe(0);
    expect(resolveMarkerRotation(180, 180)).toBe(0);
    expect(resolveMarkerRotation(359, 359)).toBe(0);

    // Carte nord en haut : la flèche indique le cap géographique.
    expect(resolveMarkerRotation(90, 0)).toBe(90);
    expect(resolveMarkerRotation(180, 0)).toBe(180);
    expect(resolveMarkerRotation(270, 0)).toBe(270);

    // Carte pivotée par l'utilisateur : la flèche reste alignée sur le terrain.
    expect(resolveMarkerRotation(90, 45)).toBe(45);
    expect(resolveMarkerRotation(45, 90)).toBe(315);
    expect(resolveMarkerRotation(10, 350)).toBe(20);
    expect(resolveMarkerRotation(350, 10)).toBe(340);

    // Cap inconnu ou rotation invalide : repli neutre vers le haut.
    expect(resolveMarkerRotation(null, 45)).toBe(0);
    expect(resolveMarkerRotation(Number.NaN, 45)).toBe(0);
    expect(resolveMarkerRotation(90, Number.NaN)).toBe(90);
    expect(resolveMarkerRotation(90, undefined)).toBe(90);
  });

  it('place le marqueur sous le centre de l’écran pour anticiper la route à venir', () => {
    const viewportHeight = 800;
    const markerY = (padding: { top: number; bottom: number }) =>
      padding.top + (viewportHeight - padding.top - padding.bottom) / 2;

    const base = computeNavigationCameraPadding({
      viewportHeight,
      topInset: 120,
      bottomInset: 80,
      left: 24,
      right: 32,
    });
    expect(base.left).toBe(24);
    expect(base.right).toBe(32);
    expect(base.top).toBeGreaterThan(base.bottom);
    expect(markerY(base) / viewportHeight).toBeCloseTo(NAVIGATION_MARKER_SCREEN_RATIO, 2);

    // Une notice plus haute réserve plus de marge basse sans déplacer le marqueur.
    const withNotices = computeNavigationCameraPadding({
      viewportHeight,
      topInset: 120,
      bottomInset: 150,
    });
    expect(markerY(withNotices)).toBeCloseTo(markerY(base), 0);

    // Un HUD démesuré est plafonné pour conserver une zone cartographique utile.
    const huge = computeNavigationCameraPadding({
      viewportHeight,
      topInset: 120,
      bottomInset: 5000,
    });
    expect(huge.bottom).toBeLessThan(viewportHeight);
    expect(viewportHeight - huge.top - huge.bottom).toBeGreaterThanOrEqual(
      Math.floor(viewportHeight * 0.22) - 1,
    );

    // Petit écran paysage : le marqueur reste dans la carte, sans padding absurde.
    const landscape = computeNavigationCameraPadding({
      viewportHeight: 300,
      topInset: 120,
      bottomInset: 70,
    });
    const landscapeMarkerY =
      landscape.top + (300 - landscape.top - landscape.bottom) / 2;
    expect(landscapeMarkerY).toBeGreaterThanOrEqual(0);
    expect(landscapeMarkerY).toBeLessThanOrEqual(300);
    expect(300 - landscape.top - landscape.bottom).toBeGreaterThan(0);

    // Valeurs invalides : repli sûr sans NaN.
    const fallback = computeNavigationCameraPadding({
      viewportHeight: Number.NaN,
      topInset: Number.NaN,
      bottomInset: Number.NaN,
      left: Number.NaN,
      right: Number.NaN,
    });
    for (const value of Object.values(fallback)) expect(Number.isFinite(value)).toBe(true);
    expect(fallback.left).toBe(28);
    expect(fallback.right).toBe(28);
  });

  it('interpole les coordonnées et applique une courbe de sortie douce', () => {
    const from = { lat: 45.76, lon: 4.83 };
    const to = { lat: 45.77, lon: 4.85 };
    expect(interpolateCoords(from, to, 0)).toEqual(from);
    expect(interpolateCoords(from, to, 0.5).lat).toBeCloseTo(45.765, 8);
    expect(interpolateCoords(from, to, 0.5).lon).toBeCloseTo(4.84, 8);
    expect(interpolateCoords(from, to, 1)).toEqual(to);
    expect(interpolateCoords(from, to, 2)).toEqual(to);
    expect(interpolateCoords(from, to, Number.NaN)).toEqual(from);

    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 8);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(Number.NaN)).toBe(0);
  });

  it('borne la durée de lissage entre 120 et 800 ms', () => {
    expect(computeSmoothingDurationMs(0, 10)).toBe(MIN_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(-5, 10)).toBe(MIN_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(Number.NaN, 10)).toBe(MIN_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(10, 0)).toBe(DEFAULT_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(10, null)).toBe(DEFAULT_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(10, Number.NaN)).toBe(DEFAULT_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(10, 10)).toBe(800);
    expect(computeSmoothingDurationMs(1, 20)).toBe(MIN_SMOOTHING_DURATION_MS);
    expect(computeSmoothingDurationMs(4.5, 10)).toBe(450);
    // 1000 km/h : 277,8 m en 1 s → borné à 800 ms.
    expect(computeSmoothingDurationMs(277.8, 277.8)).toBe(MAX_SMOOTHING_DURATION_MS);
  });

  it('adapte le zoom à la vitesse sans jamais sortir des bornes', () => {
    expect(navigationZoomForSpeed(null)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(0)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(-10)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(Number.NaN)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(50 / 3.6)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(90 / 3.6)).toBeCloseTo(16, 5);
    expect(navigationZoomForSpeed(130 / 3.6)).toBeCloseTo(15.2, 5);
    expect(navigationZoomForSpeed(1000 / 3.6)).toBeCloseTo(9, 5);
    expect(navigationZoomForSpeed(2000 / 3.6)).toBeCloseTo(7.5, 5);
    expect(navigationZoomForSpeed(10_000 / 3.6)).toBeGreaterThanOrEqual(MIN_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(10_000 / 3.6)).toBeLessThanOrEqual(MAX_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(null, 18)).toBe(18);
    expect(navigationZoomForSpeed(null, 99)).toBe(MAX_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(null, 1)).toBe(MIN_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(null, Number.NaN)).toBe(DEFAULT_NAVIGATION_ZOOM);
    expect(navigationZoomForSpeed(1000 / 3.6, 15)).toBe(7);

    // Monotone : plus la vitesse augmente, plus la carte dézoome.
    const speedsKmh = [0, 30, 50, 70, 90, 110, 130, 200, 250, 350, 500, 750, 1000, 1500, 2000, 3000];
    const zooms = speedsKmh.map(kmh => navigationZoomForSpeed(kmh / 3.6));
    for (let i = 1; i < zooms.length; i += 1) {
      expect(zooms[i]).toBeLessThanOrEqual(zooms[i - 1]);
    }
    expect(zooms[0]).toBe(17);
    expect(zooms[zooms.length - 1]).toBeGreaterThanOrEqual(MIN_NAVIGATION_ZOOM);
  });

  it('construit une pose de navigation avec repli de cap et interpole la pose complète', () => {
    const pose = createNavigationPose({ lat: 45.76, lon: 4.83 }, 370, 1000 / 3.6);
    expect(pose.heading).toBe(10);
    expect(pose.zoom).toBeCloseTo(9, 5);
    expect(pose.lat).toBe(45.76);
    expect(pose.lon).toBe(4.83);

    const fallback = createNavigationPose({ lat: 45.76, lon: 4.83 }, null, null, 120);
    expect(fallback.heading).toBe(120);
    expect(fallback.zoom).toBe(DEFAULT_NAVIGATION_ZOOM);

    const noFallback = createNavigationPose({ lat: 45.76, lon: 4.83 }, Number.NaN, null, Number.NaN);
    expect(noFallback.heading).toBe(0);

    const from = createNavigationPose({ lat: 45.76, lon: 4.83 }, 350, 0);
    const to = createNavigationPose({ lat: 45.77, lon: 4.83 }, 10, 1000 / 3.6);
    const mid = interpolateNavigationPose(from, to, 0.5);
    expect(mid.lat).toBeCloseTo(45.765, 8);
    expect(mid.heading).toBeCloseTo(0, 6);
    expect(mid.zoom).toBeCloseTo((17 + 9) / 2, 5);
    expect(mid.pitch).toBe(52);
    expect(interpolateNavigationPose(from, to, 0)).toEqual(from);
    expect(interpolateNavigationPose(from, to, 1).heading).toBeCloseTo(10, 6);
    expect(interpolateNavigationPose(from, to, 1).zoom).toBeCloseTo(9, 5);
  });

  it('intègre le pitch à la pose interpolée et le borne', () => {
    const pose = createNavigationPose({ lat: 45.76, lon: 4.83 }, 0, 0, 0, 17, 58);
    expect(pose.pitch).toBe(58);
    const flat = createNavigationPose({ lat: 45.76, lon: 4.83 }, 0, 0, 0, 17, 0);
    expect(flat.pitch).toBe(0);
    expect(createNavigationPose({ lat: 45.76, lon: 4.83 }, 0, 0, 0, 17, 120).pitch).toBe(60);
    expect(createNavigationPose({ lat: 45.76, lon: 4.83 }, 0, 0, 0, 17, -5).pitch).toBe(0);
    expect(createNavigationPose({ lat: 45.76, lon: 4.83 }, 0, 0, 0, 17, Number.NaN).pitch).toBe(
      52,
    );

    const mid = interpolateNavigationPose(pose, flat, 0.5);
    expect(mid.pitch).toBe(29);
    expect(interpolateNavigationPose(pose, flat, 0).pitch).toBe(58);
    expect(interpolateNavigationPose(pose, flat, 1).pitch).toBe(0);
    expect(interpolateNavigationPose(pose, flat, 2).pitch).toBe(0);
    expect(interpolateNavigationPose(pose, flat, Number.NaN).pitch).toBe(58);
  });
});
