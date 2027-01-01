import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { DATA_SOURCES } from '@/config/dataSources';
import { fr } from '@/i18n/fr';
import type { RouteDestination, RouteOption } from '@/types/routing';
import RoutePlannerPanel from './RoutePlannerPanel.vue';

const destination: RouteDestination = {
  id: 'photon:N:1',
  label: 'Place Bellecour',
  subtitle: '69002 Lyon, France',
  coords: { lat: 45.7575, lon: 4.8322 },
};

const primaryRoute: RouteOption = {
  id: 'primary',
  profile: 'car',
  distanceMeters: 17407,
  durationSeconds: 1565,
  geometry: [
    { lat: 45.764, lon: 4.8357 },
    { lat: 45.7575, lon: 4.8322 },
  ],
};

const alternateRoute: RouteOption = {
  ...primaryRoute,
  id: 'alternate-1',
  distanceMeters: 10566,
  durationSeconds: 1430,
};

function mountPanel(overrides: Record<string, unknown> = {}) {
  return mount(RoutePlannerPanel, {
    props: {
      destination,
      status: 'idle',
      profile: 'car',
      avoidOptions: {
        avoidHighways: false,
        avoidTolls: false,
        avoidFerries: false,
      },
      traffic: false,
      routes: [],
      selectedRouteId: null,
      originMode: 'center',
      hasUserLocation: false,
      errorMessage: '',
      ...overrides,
    },
  });
}

describe('RoutePlannerPanel', () => {
  it('affiche la destination, le profil et l’invite sans GPS puis émet close', async () => {
    const wrapper = mountPanel();

    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.text()).toContain('69002 Lyon, France');
    expect(wrapper.text()).toContain(fr.routing.idleCenterHint);
    expect(wrapper.find('.route-origin-btn').text()).toContain(fr.routing.originCenter);
    expect(wrapper.text()).not.toContain(fr.routing.originUser);
    const dataNote = wrapper.find('.route-data-note');
    expect(dataNote.exists()).toBe(true);
    expect(dataNote.findAll('a').map(link => link.attributes('href'))).toEqual([
      DATA_SOURCES.valhalla.url,
      DATA_SOURCES.openStreetMapCopyright.url,
    ]);

    await wrapper.find(`button[aria-label="${fr.routing.closeAriaLabel}"]`).trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('propose les 4 profils avec aria-pressed et émet select-profile', async () => {
    const wrapper = mountPanel({ profile: 'motorcycle' });

    const profileButtons = wrapper.findAll('.route-profile-btn');
    expect(profileButtons).toHaveLength(4);
    expect(profileButtons.map(button => button.text())).toEqual([
      'Voiture',
      'Moto',
      'Vélo',
      'Piéton',
    ]);
    expect(profileButtons[1].attributes('aria-pressed')).toBe('true');
    expect(profileButtons[0].attributes('aria-pressed')).toBe('false');

    await profileButtons[2].trigger('click');
    expect(wrapper.emitted('select-profile')).toEqual([['bicycle']]);
  });

  it('affiche « Ma position » et émet select-origin selon le choix', async () => {
    const wrapper = mountPanel({ hasUserLocation: true, originMode: 'user' });

    const originButtons = wrapper.findAll('.route-origin-btn');
    expect(originButtons).toHaveLength(2);
    expect(originButtons[0].text()).toContain(fr.routing.originUser);
    expect(originButtons[0].attributes('aria-pressed')).toBe('true');
    expect(originButtons[1].attributes('aria-pressed')).toBe('false');

    await originButtons[1].trigger('click');
    expect(wrapper.emitted('select-origin')).toEqual([['center']]);
  });

  it('propose les options d’évitement pertinentes pour la voiture avec aria-pressed et émet set-avoid', async () => {
    const wrapper = mountPanel();

    const avoidButtons = wrapper.findAll('.route-avoid-btn');
    expect(avoidButtons).toHaveLength(3);
    expect(avoidButtons.map(button => button.text())).toEqual([
      fr.routing.avoid.highways,
      fr.routing.avoid.tolls,
      fr.routing.avoid.ferries,
    ]);
    expect(avoidButtons[0].attributes('aria-label')).toBe(fr.routing.avoid.highwaysAriaLabel);
    expect(avoidButtons[0].attributes('aria-pressed')).toBe('false');
    expect(avoidButtons[1].attributes('aria-pressed')).toBe('false');
    expect(avoidButtons[2].attributes('aria-pressed')).toBe('false');
    expect(wrapper.text()).toContain(fr.routing.avoid.label);

    await avoidButtons[1].trigger('click');
    expect(wrapper.emitted('set-avoid')).toEqual([['avoidTolls', true]]);
  });

  it('émet false pour désactiver une option déjà active et filtre les options selon le profil', async () => {
    const wrapper = mountPanel({
      profile: 'car',
      avoidOptions: { avoidHighways: true, avoidTolls: false, avoidFerries: true },
    });

    const avoidButtons = wrapper.findAll('.route-avoid-btn');
    expect(avoidButtons[0].attributes('aria-pressed')).toBe('true');
    expect(avoidButtons[2].attributes('aria-pressed')).toBe('true');
    await avoidButtons[0].trigger('click');
    expect(wrapper.emitted('set-avoid')).toEqual([['avoidHighways', false]]);

    const bicycle = mountPanel({ profile: 'bicycle' });
    const bicycleButtons = bicycle.findAll('.route-avoid-btn');
    expect(bicycleButtons).toHaveLength(1);
    expect(bicycleButtons[0].text()).toBe(fr.routing.avoid.ferries);
    expect(bicycleButtons[0].attributes('aria-label')).toBe(fr.routing.avoid.ferriesAriaLabel);

    const motorcycle = mountPanel({ profile: 'motorcycle' });
    expect(motorcycle.findAll('.route-avoid-btn')).toHaveLength(3);

    const pedestrian = mountPanel({ profile: 'pedestrian' });
    const pedestrianButtons = pedestrian.findAll('.route-avoid-btn');
    expect(pedestrianButtons).toHaveLength(1);
    expect(pedestrianButtons[0].text()).toBe(fr.routing.avoid.ferries);
  });

  it('propose la bascule trafic pour les profils motorisés avec aria-pressed et émet set-traffic', async () => {
    const car = mountPanel({ profile: 'car', traffic: false });
    const trafficButton = car.find('.route-traffic-btn');
    expect(trafficButton.exists()).toBe(true);
    expect(trafficButton.text()).toContain(fr.routing.traffic.enabled);
    expect(trafficButton.attributes('aria-label')).toBe(fr.routing.traffic.ariaLabel);
    expect(trafficButton.attributes('aria-pressed')).toBe('false');
    expect(car.text()).toContain(fr.routing.traffic.label);

    await trafficButton.trigger('click');
    expect(car.emitted('set-traffic')).toEqual([[true]]);

    const motorcycle = mountPanel({ profile: 'motorcycle', traffic: true });
    expect(motorcycle.find('.route-traffic-btn').attributes('aria-pressed')).toBe('true');
    await motorcycle.find('.route-traffic-btn').trigger('click');
    expect(motorcycle.emitted('set-traffic')).toEqual([[false]]);

    for (const profile of ['bicycle', 'pedestrian'] as const) {
      const activeModes = mountPanel({ profile, traffic: true });
      expect(activeModes.find('.route-traffic-btn').exists()).toBe(false);
      expect(activeModes.find('.route-traffic-group').exists()).toBe(false);
    }
  });

  it('affiche le bouton Démarrer la navigation uniquement quand des itinéraires sont proposés', async () => {
    for (const status of ['idle', 'loading', 'empty', 'error'] as const) {
      const wrapper = mountPanel({ status });
      expect(wrapper.find('.route-start-btn').exists()).toBe(false);
    }
    const emptySuccess = mountPanel({ status: 'success', routes: [] });
    expect(emptySuccess.find('.route-start-btn').exists()).toBe(false);

    const wrapper = mountPanel({
      status: 'success',
      routes: [primaryRoute, alternateRoute],
      selectedRouteId: 'primary',
    });
    const startButton = wrapper.find('.route-start-btn');
    expect(startButton.exists()).toBe(true);
    expect(startButton.text()).toContain(fr.routing.startNavigation);
    expect(startButton.classes()).toContain('btn-primary');

    await startButton.trigger('click');
    expect(wrapper.emitted('start-navigation')).toHaveLength(1);
  });

  it('affiche le bouton Simuler la navigation avec les itinéraires et émet simulate-navigation', async () => {
    for (const status of ['idle', 'loading', 'empty', 'error'] as const) {
      const wrapper = mountPanel({ status });
      expect(wrapper.find('.route-simulate-btn').exists()).toBe(false);
    }
    const emptySuccess = mountPanel({ status: 'success', routes: [] });
    expect(emptySuccess.find('.route-simulate-btn').exists()).toBe(false);

    const wrapper = mountPanel({
      status: 'success',
      routes: [primaryRoute, alternateRoute],
      selectedRouteId: 'primary',
    });
    const simulateButton = wrapper.find('.route-simulate-btn');
    expect(simulateButton.exists()).toBe(true);
    expect(simulateButton.text()).toContain(fr.routing.simulateNavigation);
    expect(simulateButton.classes()).toContain('btn-secondary');
    expect(wrapper.find('.route-actions').findAll('button')).toHaveLength(2);

    await simulateButton.trigger('click');
    expect(wrapper.emitted('simulate-navigation')).toHaveLength(1);
    expect(wrapper.emitted('start-navigation')).toBeUndefined();
  });

  it('affiche l’état de chargement', () => {
    const wrapper = mountPanel({ status: 'loading' });

    expect(wrapper.find('[role="status"]').text()).toContain(fr.routing.loading);
  });

  it('affiche les itinéraires avec distance, durée et ETA, et émet select-route', async () => {
    const wrapper = mountPanel({
      status: 'success',
      routes: [primaryRoute, alternateRoute],
      selectedRouteId: 'primary',
    });

    const options = wrapper.findAll('.route-option');
    expect(options).toHaveLength(2);
    expect(options[0].text()).toContain(fr.routing.primary);
    expect(options[1].text()).toContain(`${fr.routing.alternate} 1`);
    expect(options[0].text()).toContain('17,4 km');
    expect(options[0].text()).toContain('26 min');
    expect(options[0].text()).toMatch(/Arrivée prévue à \d{2}:\d{2}/);
    expect(options[1].text()).toContain('10,6 km');
    expect(options[1].text()).toContain('24 min');
    expect(options[0].attributes('aria-pressed')).toBe('true');
    expect(options[1].attributes('aria-pressed')).toBe('false');

    await options[1].trigger('click');
    expect(wrapper.emitted('select-route')).toEqual([['alternate-1']]);
  });

  it('affiche un état vide avec bouton Réessayer', async () => {
    const wrapper = mountPanel({ status: 'empty', errorMessage: fr.routing.errorNoRoute });

    expect(wrapper.text()).toContain(fr.routing.errorNoRoute);
    expect(wrapper.find('.route-retry').text()).toContain(fr.routing.retry);

    await wrapper.find('.route-retry').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('affiche une erreur accessible avec bouton Réessayer', async () => {
    const wrapper = mountPanel({ status: 'error', errorMessage: fr.routing.errorTimeout });

    const alert = wrapper.find('[role="alert"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain(fr.routing.errorTimeout);

    await alert.find('.route-retry').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('affiche la notice de provenance périmée en rôle status', () => {
    const withoutNotice = mountPanel({ status: 'success', routes: [primaryRoute] });
    expect(withoutNotice.find('.route-source-notice').exists()).toBe(false);

    const wrapper = mountPanel({
      status: 'success',
      routes: [primaryRoute],
      sourceNotice: fr.routing.staleRouteNotice,
    });
    const notice = wrapper.find('.route-source-notice');
    expect(notice.exists()).toBe(true);
    expect(notice.attributes('role')).toBe('status');
    expect(notice.text()).toBe(fr.routing.staleRouteNotice);
  });
});
