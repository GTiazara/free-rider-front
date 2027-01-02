import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import type { RouteStep } from '@/types/routing';
import type { NavigationState } from '@/utils/navigation';
import NavigationPanel from './NavigationPanel.vue';

const step: RouteStep = {
  index: 0,
  instruction: 'Conduisez vers le nord',
  verbalInstruction: 'Conduisez vers le nord',
  distanceMeters: 500,
  durationSeconds: 60,
  geometryIndex: 0,
  endGeometryIndex: 1,
  streetNames: [],
  maneuverType: 1,
  roundaboutExitCount: null,
  lanes: [],
};

const progress: NavigationState = {
  hasFix: true,
  position: { lat: 45.76, lon: 4.83 },
  progressMeters: 100,
  remainingMeters: 1240,
  remainingDurationSeconds: 480,
  progressRatio: 0.1,
  distanceFromRouteMeters: 0,
  snappedPoint: { lat: 45.76, lon: 4.83 },
  segmentIndex: 0,
  steps: [step],
  currentStepIndex: 0,
  currentStep: step,
  nextStep: null,
  distanceToNextStepMeters: 0,
  routeBearingDegrees: null,
  offRoute: false,
  arrived: false,
  routeLengthMeters: 1340,
};

function mountPanel(overrides: Record<string, unknown> = {}) {
  return mount(NavigationPanel, {
    props: {
      status: 'navigating',
      progress,
      speedMetersPerSecond: 12.5,
      destinationLabel: 'Place Bellecour',
      routeDistanceMeters: 1340,
      routeDurationSeconds: 500,
      gpsError: null,
      gpsPending: false,
      notice: '',
      rerouteError: '',
      offline: false,
      ...overrides,
    },
  });
}

describe('NavigationPanel', () => {
  it('affiche les indicateurs essentiels en bas et ouvre vitesse, distance, durée, ETA, destination puis arrêt via le speed-dial', async () => {
    const wrapper = mountPanel();

    expect(wrapper.find('.nav-speed').text()).toBe('45 km/h');
    expect(wrapper.find('.nav-remaining-duration').text()).toBe('8 min');
    expect(wrapper.find('.nav-dial-panel').isVisible()).toBe(false);
    const toggle = wrapper.find('.nav-dial-toggle');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.attributes('aria-label')).toBe(fr.navigation.dialOpenAriaLabel);
    expect(toggle.attributes('aria-controls')).toBe('nav-dial-details');

    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(toggle.attributes('aria-label')).toBe(fr.navigation.dialCloseAriaLabel);
    const panelStyleWhenOpen = wrapper.find('.nav-dial-panel').attributes('style') ?? '';
    expect(panelStyleWhenOpen).not.toContain('display: none');
    expect(wrapper.find('.nav-remaining-distance').text()).toBe('1,2 km');
    expect(wrapper.find('.nav-eta').text()).toMatch(/^\d{2}:\d{2}$/);
    expect(wrapper.text()).toContain(fr.navigation.destinationLabel);
    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.find('.nav-stop-btn').text()).toContain(fr.navigation.stop);

    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.nav-dial-panel').attributes('style') ?? '').toContain('display: none');

    await toggle.trigger('click');
    await wrapper.find('.nav-stop-btn').trigger('click');
    expect(wrapper.emitted('stop')).toHaveLength(1);
    expect(wrapper.find('.nav-dial-toggle').attributes('aria-expanded')).toBe('false');
  });

  it('regroupe la vitesse instantanée et la limitation dans des cadrans ronds dédiés en bas à gauche', () => {
    const limitedStep: RouteStep = { ...step, speedLimitKmh: 50 };
    const limitedProgress: NavigationState = {
      ...progress,
      steps: [limitedStep],
      currentStep: limitedStep,
    };
    const wrapper = mountPanel({
      progress: limitedProgress,
      speedMetersPerSecond: 12.5,
    });

    const cluster = wrapper.find('.nav-speed-cluster');
    expect(cluster.exists()).toBe(true);
    expect(cluster.attributes('aria-label')).toBe(fr.navigation.speedClusterAriaLabel);

    const speed = cluster.find('.nav-speed');
    expect(speed.exists()).toBe(true);
    expect(speed.attributes('role')).toBe('img');
    expect(speed.attributes('aria-label')).toBe(
      fr.navigation.speedValueAriaLabel.replace('{speed}', '45 km/h'),
    );
    expect(speed.find('.nav-speed-value').text()).toBe('45');
    expect(speed.find('.nav-speed-unit').text()).toBe(fr.navigation.speedUnit);
    expect(speed.text()).toBe('45 km/h');
    expect(speed.attributes('style') ?? '').toContain('--nav-speed-progress: 72%');
    expect(speed.classes()).not.toContain('nav-speed--overspeed');

    const limit = cluster.find('.nav-speed-limit');
    expect(limit.exists()).toBe(true);
    expect(limit.attributes('role')).toBe('img');
    expect(limit.find('.nav-speed-limit-sign').text()).toBe('50');
    expect(limit.text()).toContain(
      `${fr.navigation.speedLimitShort} 50 ${fr.navigation.speedUnit}`,
    );
    expect(limit.classes()).not.toContain('nav-speed-limit--exceeded');

    // Le résumé compact ne garde que le temps restant et le speed-dial.
    const summary = wrapper.find('.nav-summary');
    expect(summary.find('.nav-speed').exists()).toBe(false);
    expect(summary.find('.nav-speed-limit').exists()).toBe(false);
    expect(summary.find('.nav-remaining-duration').text()).toBe('8 min');
    expect(summary.find('.nav-dial-toggle').exists()).toBe(true);
    expect(wrapper.find('.nav-speed-cluster').element.closest('.nav-bottom')).not.toBeNull();

    // En survitesse, le cadran de vitesse et la limitation passent en alerte.
    const fast = mountPanel({
      progress: limitedProgress,
      speedMetersPerSecond: 20,
    });
    expect(fast.find('.nav-speed').classes()).toContain('nav-speed--overspeed');
    expect(fast.find('.nav-speed-limit').classes()).toContain('nav-speed-limit--exceeded');

    // Sans limitation connue, seul le cadran de vitesse est affiché.
    const noLimit = mountPanel({ speedMetersPerSecond: 20 });
    expect(noLimit.find('.nav-speed-cluster .nav-speed').exists()).toBe(true);
    expect(noLimit.find('.nav-speed-cluster .nav-speed-limit').exists()).toBe(false);
  });

  it('affiche la cohérence entre le cap utilisateur et la direction de l’itinéraire', () => {
    const withRouteBearing: NavigationState = { ...progress, routeBearingDegrees: 0 };
    const aligned = mountPanel({
      progress: withRouteBearing,
      heading: 20,
      mapBearing: 0,
      speedMetersPerSecond: 10,
    });
    const summary = aligned.find('.nav-summary');
    const indicator = summary.find('.nav-coherence');
    expect(indicator.exists()).toBe(true);
    expect(indicator.attributes('role')).toBe('img');
    expect(indicator.attributes('data-status')).toBe('aligned');
    expect(indicator.attributes('aria-label')).toBe(
      `Cap : ${fr.navigation.directionCoherence.summaryAligned.replace('{angle}', '20')}`,
    );
    expect(indicator.find('.nav-coherence-route').attributes('style')).toContain(
      'rotate(0deg)',
    );
    expect(indicator.find('.nav-coherence-user').attributes('style')).toContain(
      'rotate(20deg)',
    );
    expect(indicator.find('.nav-coherence-idle').exists()).toBe(false);
    expect(indicator.classes()).toContain('nav-coherence--aligned');
    expect(aligned.find('.nav-coherence-detail-status').text()).toBe(
      fr.navigation.directionCoherence.statusAligned,
    );
    expect(aligned.find('.nav-coherence-detail-angle').text()).toContain('20°');
    expect(aligned.find('.nav-coherence-legend').text()).toContain(
      fr.navigation.directionCoherence.userLegend,
    );
    expect(aligned.find('.nav-coherence-legend').text()).toContain(
      fr.navigation.directionCoherence.routeLegend,
    );

    const deviating = mountPanel({
      progress: withRouteBearing,
      heading: 90,
      speedMetersPerSecond: 10,
    });
    expect(deviating.find('.nav-coherence').attributes('data-status')).toBe('deviating');
    expect(deviating.find('.nav-coherence-detail-status').text()).toBe(
      fr.navigation.directionCoherence.statusDeviating,
    );

    const wrongWay = mountPanel({
      progress: withRouteBearing,
      heading: 180,
      speedMetersPerSecond: 10,
    });
    expect(wrongWay.find('.nav-coherence').attributes('data-status')).toBe('wrong-way');
    expect(wrongWay.find('.nav-coherence').classes()).toContain('nav-coherence--wrong-way');
    expect(wrongWay.find('.nav-coherence').attributes('aria-label')).toBe(
      `Cap : ${fr.navigation.directionCoherence.summaryWrongWay.replace('{angle}', '180')}`,
    );
    expect(wrongWay.find('.nav-coherence-detail-status').text()).toBe(
      fr.navigation.directionCoherence.statusWrongWay,
    );

    // À l'arrêt, le cap opposé reste un simple écart (pas de contresens).
    const stopped = mountPanel({
      progress: withRouteBearing,
      heading: 180,
      speedMetersPerSecond: 0,
    });
    expect(stopped.find('.nav-coherence').attributes('data-status')).toBe('deviating');

    // Les flèches sont exprimées dans le repère de la carte (rotation par le bearing).
    const rotated = mountPanel({
      progress: { ...progress, routeBearingDegrees: 80 },
      heading: 100,
      mapBearing: 90,
      speedMetersPerSecond: 10,
    });
    expect(rotated.find('.nav-coherence-route').attributes('style')).toContain(
      'rotate(350deg)',
    );
    expect(rotated.find('.nav-coherence-user').attributes('style')).toContain(
      'rotate(10deg)',
    );

    // Sans cap ou sans cap d'itinéraire : état neutre en attente.
    const unknown = mountPanel({ speedMetersPerSecond: 10 });
    expect(unknown.find('.nav-coherence').attributes('data-status')).toBe('unknown');
    expect(unknown.find('.nav-coherence').attributes('aria-label')).toContain(
      fr.navigation.directionCoherence.summaryUnknown,
    );
    expect(unknown.find('.nav-coherence-route').exists()).toBe(false);
    expect(unknown.find('.nav-coherence-user').exists()).toBe(false);
    expect(unknown.find('.nav-coherence-idle').exists()).toBe(true);
  });

  it('propose les cinq styles de marqueur et bascule la perspective avec des contrôles accessibles', async () => {
    const wrapper = mountPanel();
    await wrapper.find('.nav-dial-toggle').trigger('click');
    const controls = wrapper.find('.nav-presentation-controls');
    expect(controls.exists()).toBe(true);

    const select = controls.find('select');
    expect(select.exists()).toBe(true);
    expect(select.attributes('aria-label')).toBe(fr.navigation.markerStyleLabel);
    expect((select.element as HTMLSelectElement).value).toBe('classic');
    const options = select.findAll('option');
    expect(options.map(option => option.attributes('value'))).toEqual([
      'classic',
      'car',
      'motorcycle',
      'cyclist',
      'pedestrian',
    ]);
    expect(options.map(option => option.text())).toEqual([
      fr.navigation.markerStyles.classic,
      fr.navigation.markerStyles.car,
      fr.navigation.markerStyles.motorcycle,
      fr.navigation.markerStyles.cyclist,
      fr.navigation.markerStyles.pedestrian,
    ]);

    await select.setValue('cyclist');
    expect(wrapper.emitted('set-marker-style')).toEqual([['cyclist']]);

    const toggle = controls.find('.nav-perspective-toggle');
    expect(toggle.exists()).toBe(true);
    expect(toggle.attributes('aria-pressed')).toBe('true');
    expect(toggle.attributes('aria-label')).toBe(fr.navigation.switchTo2d);
    expect(toggle.text()).toBe(fr.navigation.perspective3d);
    await toggle.trigger('click');
    expect(wrapper.emitted('set-perspective-mode')).toEqual([['2d']]);

    const flat = mountPanel({ markerStyle: 'pedestrian', perspectiveMode: '2d' });
    await flat.find('.nav-dial-toggle').trigger('click');
    expect((flat.find('.nav-presentation-field select').element as HTMLSelectElement).value).toBe(
      'pedestrian',
    );
    const flatToggle = flat.find('.nav-perspective-toggle');
    expect(flatToggle.attributes('aria-pressed')).toBe('false');
    expect(flatToggle.attributes('aria-label')).toBe(fr.navigation.switchTo3d);
    expect(flatToggle.text()).toBe(fr.navigation.perspective2d);
    await flatToggle.trigger('click');
    expect(flat.emitted('set-perspective-mode')).toEqual([['3d']]);
  });

  it('utilise les valeurs de l\'itinéraire quand aucune progression n\'est encore disponible', () => {
    const wrapper = mountPanel({
      progress: null,
      speedMetersPerSecond: null,
      gpsPending: true,
    });

    expect(wrapper.find('.nav-speed').text()).toBe(fr.routing.unavailableValue);
    expect(wrapper.find('.nav-speed-unit').exists()).toBe(false);
    expect(wrapper.find('.nav-remaining-distance').text()).toBe('1,3 km');
    expect(wrapper.find('.nav-remaining-duration').text()).toBe('8 min');
    expect(wrapper.find('.nav-waiting-gps').text()).toContain(fr.navigation.waitingGps);
    // Les notices restent visibles sans ouvrir le speed-dial.
    expect(wrapper.find('.nav-notices').exists()).toBe(true);
    expect(wrapper.find('.nav-dial-panel').attributes('style') ?? '').toContain('display: none');
  });

  it('affiche l’état d’arrivée avec un bouton Terminer qui émet stop', async () => {
    const wrapper = mountPanel({
      status: 'arrived',
      offline: true,
      notice: fr.navigation.rerouted,
      rerouteError: fr.navigation.rerouteFailed,
    });

    expect(wrapper.text()).toContain(fr.navigation.arrivedTitle);
    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.find('.nav-summary').exists()).toBe(false);
    expect(wrapper.find('.nav-dial-toggle').exists()).toBe(false);
    expect(wrapper.find('.nav-notices').exists()).toBe(false);
    const finish = wrapper.find('.nav-finish-btn');
    expect(finish.text()).toContain(fr.navigation.finish);
    await finish.trigger('click');
    expect(wrapper.emitted('stop')).toHaveLength(1);
  });

  it('affiche l’erreur GPS avec un bouton Réessayer qui émet retry-gps', async () => {
    const denied = mountPanel({ gpsError: 'denied' });
    expect(denied.find('.nav-gps-error').text()).toContain(fr.navigation.gpsDenied);
    expect(denied.find('.nav-notice-info').exists()).toBe(false);
    await denied.find('.nav-retry-gps-btn').trigger('click');
    expect(denied.emitted('retry-gps')).toHaveLength(1);

    const unavailable = mountPanel({
      gpsError: 'unavailable',
      notice: fr.navigation.gpsUnavailable,
    });
    expect(unavailable.find('.nav-gps-error').text()).toContain(fr.navigation.gpsUnavailable);
    expect(unavailable.find('.nav-notice-info').exists()).toBe(false);
  });

  it('affiche la limitation de vitesse du tronçon et alerte en cas de survitesse', () => {
    const limitedStep: RouteStep = { ...step, speedLimitKmh: 50 };
    const limitedProgress: NavigationState = {
      ...progress,
      steps: [limitedStep],
      currentStep: limitedStep,
    };

    const calm = mountPanel({
      progress: limitedProgress,
      speedMetersPerSecond: 55 / 3.6,
    });
    expect(calm.find('.nav-speed-limit').exists()).toBe(true);
    expect(calm.find('.nav-speed-limit-sign').text()).toBe('50');
    expect(calm.find('.nav-speed-limit-text').text()).toBe(
      `${fr.navigation.speedLimitShort} 50 ${fr.navigation.speedUnit}`,
    );
    expect(calm.find('.nav-speed-limit').attributes('aria-label')).toBe(
      `${fr.navigation.speedLimitLabel} : 50 ${fr.navigation.speedUnit}`,
    );
    expect(calm.find('.nav-speed-limit').classes()).not.toContain('nav-speed-limit--exceeded');
    expect(calm.find('.nav-overspeed').exists()).toBe(false);

    const fast = mountPanel({
      progress: limitedProgress,
      speedMetersPerSecond: 60 / 3.6,
    });
    expect(fast.find('.nav-speed-limit').classes()).toContain('nav-speed-limit--exceeded');
    const alert = fast.find('.nav-overspeed');
    expect(alert.exists()).toBe(true);
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toBe(
      fr.navigation.overspeedWarning.replace('{speed}', '60').replace('{limit}', '50'),
    );
    expect(alert.text()).toContain('60 km/h');
    expect(alert.text()).toContain('50 km/h');

    // Juste au-dessus de la tolérance de 5 km/h (55,1 km/h).
    const barely = mountPanel({
      progress: limitedProgress,
      speedMetersPerSecond: 55.1 / 3.6,
    });
    expect(barely.find('.nav-overspeed').exists()).toBe(true);

    // Sans limitation connue : aucun badge ni alerte, même à vitesse élevée.
    const noLimit = mountPanel({ speedMetersPerSecond: 60 });
    expect(noLimit.find('.nav-speed-limit').exists()).toBe(false);
    expect(noLimit.find('.nav-overspeed').exists()).toBe(false);

    // En recalcul, la limitation courante reste visible.
    const recalculating = mountPanel({
      progress: limitedProgress,
      status: 'recalculating',
      speedMetersPerSecond: 10,
      notice: fr.navigation.rerouting,
    });
    expect(recalculating.find('.nav-speed-limit').exists()).toBe(true);
    expect(recalculating.find('.nav-rerouting').exists()).toBe(true);
  });

  it('affiche le signal GPS obsolète sans doublon et le masque si erreur GPS ou arrivée', () => {
    const stale = mountPanel({ gpsStale: true, notice: fr.navigation.gpsStale });
    expect(stale.find('.nav-gps-stale').text()).toContain(fr.navigation.gpsStale);
    expect(stale.find('.nav-gps-stale').attributes('role')).toBe('status');
    expect(stale.find('.nav-notice-info').exists()).toBe(false);

    const staleWithOtherNotice = mountPanel({
      gpsStale: true,
      notice: fr.navigation.rerouted,
    });
    expect(staleWithOtherNotice.find('.nav-gps-stale').exists()).toBe(true);
    expect(staleWithOtherNotice.find('.nav-notice-info').text()).toContain(
      fr.navigation.rerouted,
    );

    const staleWithError = mountPanel({
      gpsStale: true,
      gpsError: 'denied',
      notice: fr.navigation.gpsDenied,
    });
    expect(staleWithError.find('.nav-gps-stale').exists()).toBe(false);
    expect(staleWithError.find('.nav-gps-error').exists()).toBe(true);

    const arrivedStale = mountPanel({ status: 'arrived', gpsStale: true });
    expect(arrivedStale.find('.nav-gps-stale').exists()).toBe(false);
  });

  it('affiche la notice de simulation en cours, son sélecteur ×1…×10 et la masque à l’arrivée', async () => {
    const active = mountPanel({ simulation: true });
    const notice = active.find('.nav-simulation');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain(fr.navigation.simulation.active);
    expect(notice.attributes('role')).toBe('status');
    expect(active.find('.nav-waiting-gps').exists()).toBe(false);

    const select = notice.find('select.nav-simulation-scale');
    expect(select.exists()).toBe(true);
    expect(select.attributes('aria-label')).toBe(fr.navigation.simulation.timeScaleAriaLabel);
    expect((select.element as HTMLSelectElement).value).toBe('1');
    const options = select.findAll('option');
    expect(options).toHaveLength(10);
    expect(options.map(option => option.text())).toEqual([
      fr.navigation.simulation.timeScaleRealtimeOption,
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

    await select.setValue('4');
    expect(active.emitted('set-simulation-time-scale')).toEqual([[4]]);

    const ten = mountPanel({ simulation: true, simulationTimeScale: 10 });
    expect((ten.find('.nav-simulation-scale').element as HTMLSelectElement).value).toBe('10');

    const inactive = mountPanel({ simulation: false });
    expect(inactive.find('.nav-simulation').exists()).toBe(false);

    const arrived = mountPanel({ simulation: true, status: 'arrived' });
    expect(arrived.find('.nav-simulation').exists()).toBe(false);
    expect(arrived.find('.nav-arrived').exists()).toBe(true);
  });

  it('affiche les états recalcul, hors ligne, erreur de recalcul et information', () => {
    const recalculating = mountPanel({
      status: 'recalculating',
      notice: fr.navigation.rerouting,
    });
    expect(recalculating.find('.nav-rerouting').text()).toContain(fr.navigation.rerouting);
    expect(recalculating.find('.nav-notice-info').exists()).toBe(false);

    const offline = mountPanel({ offline: true });
    expect(offline.find('.nav-offline-notice').text()).toContain(fr.navigation.offlineNotice);

    const rerouteError = mountPanel({
      offline: true,
      rerouteError: fr.navigation.rerouteOffline,
    });
    expect(rerouteError.find('.nav-reroute-error').text()).toContain(fr.navigation.rerouteOffline);
    expect(rerouteError.find('.nav-offline-notice').exists()).toBe(false);

    const notice = mountPanel({ notice: fr.navigation.rerouted });
    expect(notice.find('.nav-notice-info').text()).toContain(fr.navigation.rerouted);

    const online = mountPanel({ offline: false });
    expect(online.find('.nav-notices').exists()).toBe(false);
  });

  it('affiche qualité GNSS, précision filtrée, source et état stationnaire dans le speed-dial', async () => {
    const wrapper = mountPanel({
      gnssQuality: 'excellent',
      gnssAccuracyMeters: 4,
      gnssRawAccuracyMeters: 4,
      speedSource: 'gnss',
      speedConfidence: 'high',
      isStationary: true,
      speedMetersPerSecond: 0,
    });
    const speed = wrapper.find('.nav-speed');
    expect(speed.attributes('data-gnss-quality')).toBe('excellent');
    expect(speed.attributes('data-speed-source')).toBe('gnss');
    expect(wrapper.find('.nav-gnss-poor').exists()).toBe(false);

    await wrapper.find('.nav-dial-toggle').trigger('click');
    const detail = wrapper.find('.nav-gnss-detail');
    expect(detail.isVisible()).toBe(true);
    expect(detail.classes()).toContain('nav-gnss-detail--excellent');
    expect(detail.text()).toContain(fr.navigation.gnss.quality.excellent);
    expect(detail.find('.nav-gnss-accuracy').text()).toBe(
      fr.navigation.gnss.accuracyValue.replace('{meters}', '4'),
    );
    expect(detail.text()).toContain(fr.navigation.gnss.speedSource.gnss);
    expect(detail.text()).toContain(fr.navigation.gnss.stationary);
  });

  it('distingue précision filtrée (détail) et précision brute (notice GNSS faible)', async () => {
    const wrapper = mountPanel({
      gnssQuality: 'poor',
      gnssAccuracyMeters: 7,
      gnssRawAccuracyMeters: 58,
      speedSource: 'derived',
      speedMetersPerSecond: 12,
    });
    const speed = wrapper.find('.nav-speed');
    expect(speed.attributes('data-gnss-quality')).toBe('poor');
    expect(speed.attributes('data-speed-source')).toBe('derived');

    const poor = wrapper.find('.nav-gnss-poor');
    expect(poor.exists()).toBe(true);
    expect(poor.attributes('role')).toBe('status');
    expect(poor.text()).toContain(
      fr.navigation.gnss.poorNotice.replace('{accuracy}', '±58 m'),
    );
    expect(poor.text()).not.toContain('±7 m');

    await wrapper.find('.nav-dial-toggle').trigger('click');
    const detail = wrapper.find('.nav-gnss-detail');
    expect(detail.classes()).toContain('nav-gnss-detail--poor');
    expect(detail.text()).toContain(fr.navigation.gnss.quality.poor);
    expect(detail.find('.nav-gnss-accuracy').text()).toBe('±7 m');
    expect(detail.text()).toContain(fr.navigation.gnss.speedSource.derived);
    expect(detail.text()).not.toContain(fr.navigation.gnss.stationary);
  });

  it('replie la précision du détail et de la notice sur la valeur disponible', async () => {
    const rawOnly = mountPanel({ gnssQuality: 'poor', gnssRawAccuracyMeters: 58 });
    expect(rawOnly.find('.nav-gnss-poor').text()).toContain('±58 m');
    await rawOnly.find('.nav-dial-toggle').trigger('click');
    expect(rawOnly.find('.nav-gnss-accuracy').text()).toBe('±58 m');

    const filteredOnly = mountPanel({ gnssQuality: 'poor', gnssAccuracyMeters: 58 });
    expect(filteredOnly.find('.nav-gnss-poor').text()).toContain('±58 m');
    await filteredOnly.find('.nav-dial-toggle').trigger('click');
    expect(filteredOnly.find('.nav-gnss-accuracy').text()).toBe('±58 m');

    const missing = mountPanel({ gnssQuality: 'none', gnssAccuracyMeters: null });
    expect(missing.find('.nav-gnss-poor').exists()).toBe(false);
    await missing.find('.nav-dial-toggle').trigger('click');
    expect(missing.find('.nav-gnss-accuracy').exists()).toBe(false);
    expect(missing.find('.nav-gnss-detail').text()).toContain(
      fr.navigation.gnss.quality.none,
    );
    expect(missing.find('.nav-gnss-detail').text()).toContain(
      fr.navigation.gnss.speedSource.none,
    );
  });

  it('masque la notice GNSS faible en simulation, à l’arrivée, en erreur GPS ou GPS obsolète', () => {
    const base = { gnssQuality: 'poor' as const, gnssRawAccuracyMeters: 58 };
    expect(mountPanel(base).find('.nav-gnss-poor').exists()).toBe(true);
    expect(mountPanel({ ...base, simulation: true }).find('.nav-gnss-poor').exists()).toBe(false);
    expect(mountPanel({ ...base, status: 'arrived' }).find('.nav-gnss-poor').exists()).toBe(false);
    expect(mountPanel({ ...base, gpsError: 'denied' }).find('.nav-gnss-poor').exists()).toBe(false);
    expect(mountPanel({ ...base, gpsStale: true }).find('.nav-gnss-poor').exists()).toBe(false);
  });
});
