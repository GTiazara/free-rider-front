import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import type { RouteLane, RouteStep } from '@/types/routing';
import type { NavigationState } from '@/utils/navigation';
import NavigationInstructionCard from './NavigationInstructionCard.vue';

const lanes: RouteLane[] = [
  { directions: ['straight'], valid: true, active: false },
  { directions: ['right'], valid: true, active: true },
  { directions: ['left'], valid: false, active: false },
];

const stepRight: RouteStep = {
  index: 1,
  instruction: 'Tournez à droite dans Rue X',
  verbalInstruction: 'Tournez à droite dans Rue X',
  distanceMeters: 300,
  durationSeconds: 30,
  geometryIndex: 2,
  endGeometryIndex: 4,
  streetNames: ['Rue X'],
  maneuverType: 10,
  roundaboutExitCount: null,
  lanes,
};

const stepRoundabout: RouteStep = {
  ...stepRight,
  index: 1,
  instruction: 'Au rond-point, prenez la deuxième sortie',
  maneuverType: 27,
  roundaboutExitCount: 2,
  lanes: [],
};

const stepCurrent: RouteStep = {
  ...stepRight,
  index: 0,
  instruction: 'Conduisez vers le nord',
  maneuverType: 1,
  lanes: [],
};

function makeProgress(overrides: Partial<NavigationState> = {}): NavigationState {
  return {
    hasFix: true,
    position: { lat: 45.76, lon: 4.83 },
    progressMeters: 120,
    remainingMeters: 900,
    remainingDurationSeconds: 80,
    progressRatio: 0.1,
    distanceFromRouteMeters: 0,
    snappedPoint: { lat: 45.76, lon: 4.83 },
    segmentIndex: 0,
    steps: [stepCurrent, stepRight],
    currentStepIndex: 0,
    currentStep: stepCurrent,
    nextStep: stepRight,
    distanceToNextStepMeters: 180,
    routeBearingDegrees: null,
    offRoute: false,
    arrived: false,
    routeLengthMeters: 1000,
    ...overrides,
  };
}

function mountCard(overrides: Record<string, unknown> = {}) {
  return mount(NavigationInstructionCard, {
    props: {
      status: 'navigating',
      progress: makeProgress(),
      voiceEnabled: true,
      destinationLabel: 'Place Bellecour',
      ...overrides,
    },
  });
}

describe('NavigationInstructionCard', () => {
  it('affiche la prochaine manœuvre, sa distance et les voies', () => {
    const wrapper = mountCard();

    expect(wrapper.text()).toContain(fr.navigation.eyebrow);
    expect(wrapper.find('.nav-maneuver-distance').text()).toBe('180 m');
    expect(wrapper.find('.nav-instruction').text()).toBe(stepRight.instruction);
    const laneEls = wrapper.findAll('.nav-lane');
    expect(laneEls).toHaveLength(3);
    expect(laneEls[0].classes()).toContain('valid');
    expect(laneEls[0].classes()).not.toContain('active');
    expect(laneEls[1].classes()).toContain('active');
    expect(laneEls[2].classes()).toContain('invalid');
    expect(laneEls[0].attributes('aria-label')).toBe(fr.navigation.lanes.directions.straight);
    expect(laneEls[1].attributes('aria-label')).toBe(
      `${fr.navigation.lanes.directions.right}, ${fr.navigation.lanes.recommended}`,
    );
    expect(laneEls[2].attributes('aria-label')).toBe(fr.navigation.lanes.directions.left);
    expect(laneEls[1].attributes('title')).toBe(
      `${fr.navigation.lanes.directions.right}, ${fr.navigation.lanes.recommended}`,
    );
    expect(wrapper.find('.nav-lanes').attributes('aria-label')).toBe(fr.navigation.lanes.label);
    expect(wrapper.find('.nav-waiting').exists()).toBe(false);
  });

  it('signale le suivi local en français pendant le guidage', () => {
    const wrapper = mountCard();
    const badge = wrapper.find('.nav-local-processing');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toBe(fr.navigation.localProcessing);
    expect(badge.attributes('title')).toBe(fr.navigation.localProcessingTitle);
    expect(badge.attributes('role')).toBe('note');

    // Le badge reste présent tant que la carte d'instruction est affichée,
    // y compris avant le premier relevé GPS.
    const waiting = mountCard({ progress: null });
    expect(waiting.find('.nav-local-processing').exists()).toBe(true);
  });

  it('affiche le nombre de sorties d’un rond-point et masque les voies vides', () => {
    const wrapper = mountCard({
      progress: makeProgress({ nextStep: stepRoundabout }),
    });

    expect(wrapper.text()).toContain('Sortie 2');
    expect(wrapper.find('.nav-instruction').text()).toBe(stepRoundabout.instruction);
    expect(wrapper.find('.nav-lanes').exists()).toBe(false);
  });

  it('ne recommande aucune voie quand les données de voies sont absentes', () => {
    const wrapper = mountCard({
      progress: makeProgress({ nextStep: stepCurrent }),
    });
    expect(wrapper.find('.nav-instruction').text()).toBe(stepCurrent.instruction);
    expect(wrapper.find('.nav-lanes').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(fr.navigation.lanes.recommended);
  });

  it('affiche l’attente du GPS tant qu’aucune progression n’est disponible', () => {
    const wrapper = mountCard({ progress: null });

    expect(wrapper.find('.nav-waiting').text()).toContain(fr.navigation.waitingGps);
    expect(wrapper.find('.nav-card-body').exists()).toBe(false);
  });

  it('affiche « Direction … » quand la prochaine étape est la destination', () => {
    const destinationStep: RouteStep = {
      ...stepRight,
      index: 0,
      maneuverType: 4,
      instruction: 'Vous êtes arrivé',
      lanes: [],
    };
    const wrapper = mountCard({
      progress: makeProgress({
        currentStep: destinationStep,
        nextStep: destinationStep,
        distanceToNextStepMeters: 40,
        remainingMeters: 40,
      }),
    });

    expect(wrapper.find('.nav-instruction').text()).toBe('Direction Place Bellecour');
    expect(wrapper.find('.nav-maneuver-distance').text()).toBe('40 m');

    const fallbackDestination = mountCard({
      destinationLabel: undefined,
      progress: makeProgress({
        currentStep: destinationStep,
        nextStep: destinationStep,
        remainingMeters: 30,
      }),
    });
    expect(fallbackDestination.find('.nav-instruction').text()).toBe(
      'Direction votre destination',
    );
  });

  it('se replie sur l’étape courante ou l’instruction générique', () => {
    const currentOnly = mountCard({
      progress: makeProgress({ nextStep: null, remainingMeters: 250, currentStep: stepCurrent }),
    });
    expect(currentOnly.find('.nav-instruction').text()).toBe(stepCurrent.instruction);
    expect(currentOnly.find('.nav-maneuver-distance').text()).toBe('250 m');

    const noSteps = mountCard({
      progress: makeProgress({ nextStep: null, currentStep: null, steps: [], remainingMeters: 90 }),
    });
    expect(noSteps.find('.nav-instruction').text()).toBe(fr.navigation.fallbackInstruction);
    expect(noSteps.find('.nav-maneuver-distance').text()).toBe('90 m');
  });

  it('affiche les bandeaux hors itinéraire et recalcul selon le statut', () => {
    const offRoute = mountCard({ progress: makeProgress({ offRoute: true }) });
    expect(offRoute.find('.nav-offroute-badge').text()).toContain(fr.navigation.offRoute);
    expect(offRoute.find('.nav-recalc-badge').exists()).toBe(false);

    const recalculating = mountCard({
      status: 'recalculating',
      progress: makeProgress({ offRoute: true }),
    });
    expect(recalculating.find('.nav-recalc-badge').text()).toContain(fr.navigation.recalculating);
    expect(recalculating.find('.nav-offroute-badge').exists()).toBe(false);
  });

  it('émet toggle-voice et reflète l’état de la voix', async () => {
    const enabled = mountCard({ voiceEnabled: true });
    const button = enabled.find('.nav-voice-btn');
    expect(button.attributes('aria-label')).toBe(fr.navigation.voice.muteAriaLabel);
    expect(button.attributes('aria-pressed')).toBe('true');
    await button.trigger('click');
    expect(enabled.emitted('toggle-voice')).toHaveLength(1);

    const muted = mountCard({ voiceEnabled: false });
    expect(muted.find('.nav-voice-btn').attributes('aria-label')).toBe(
      fr.navigation.voice.unmuteAriaLabel,
    );
    expect(muted.find('.nav-voice-btn').attributes('aria-pressed')).toBe('false');
  });
});
