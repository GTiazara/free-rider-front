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
  it('affiche vitesse, distance, durée, ETA et destination, puis émet stop', async () => {
    const wrapper = mountPanel();

    expect(wrapper.find('.nav-speed').text()).toBe('45 km/h');
    expect(wrapper.find('.nav-remaining-distance').text()).toBe('1,2 km');
    expect(wrapper.find('.nav-remaining-duration').text()).toBe('8 min');
    expect(wrapper.find('.nav-eta').text()).toMatch(/^\d{2}:\d{2}$/);
    expect(wrapper.text()).toContain(fr.navigation.destinationLabel);
    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.find('.nav-stop-btn').text()).toContain(fr.navigation.stop);

    await wrapper.find('.nav-stop-btn').trigger('click');
    expect(wrapper.emitted('stop')).toHaveLength(1);
  });

  it('utilise les valeurs de l’itinéraire quand aucune progression n’est encore disponible', () => {
    const wrapper = mountPanel({
      progress: null,
      speedMetersPerSecond: null,
      gpsPending: true,
    });

    expect(wrapper.find('.nav-speed').text()).toBe(fr.routing.unavailableValue);
    expect(wrapper.find('.nav-remaining-distance').text()).toBe('1,3 km');
    expect(wrapper.find('.nav-remaining-duration').text()).toBe('8 min');
    expect(wrapper.find('.nav-waiting-gps').text()).toContain(fr.navigation.waitingGps);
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
});
