import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from '@ionic/vue-router';
import { flushPromises, mount } from '@vue/test-utils';
import { IonApp, IonRouterOutlet, IonicVue } from '@ionic/vue';
import { routes } from '@/router';
import { fr } from '@/i18n/fr';

vi.mock('@/components/map/MapCanvas.vue', () => ({
  default: {
    name: 'MapCanvas',
    props: ['styleUrl', 'initialViewport', 'userLocation', 'selectedPlace'],
    template: '<div class="stub-map-canvas" />',
    methods: {
      flyTo: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      resetNorth: vi.fn(),
      reloadStyle: vi.fn(),
      resize: vi.fn(),
    },
  },
}));

describe('Navigation par onglets (intégration router)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirige / et les routes inconnues vers /tabs/carte', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/');
    await router.isReady();
    expect(router.currentRoute.value.fullPath).toBe('/tabs/carte');

    await router.push('/route-inconnue');
    expect(router.currentRoute.value.fullPath).toBe('/tabs/carte');
  });

  it('affiche les 5 onglets français et permet de naviguer vers chaque section', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/tabs/carte');
    await router.isReady();

    const wrapper = mount(
      {
        components: { IonApp, IonRouterOutlet },
        template: '<IonApp><IonRouterOutlet /></IonApp>',
      },
      {
        global: {
          plugins: [[IonicVue, { mode: 'ios' }], router],
        },
      },
    );
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain(fr.tabs.map);
    expect(text).toContain(fr.tabs.explore);
    expect(text).toContain(fr.tabs.community);
    expect(text).toContain(fr.tabs.trips);
    expect(text).toContain(fr.tabs.profile);

    await router.push('/tabs/explorer');
    expect(router.currentRoute.value.name).toBe('explorer');
    await router.push('/tabs/communaute');
    expect(router.currentRoute.value.name).toBe('communaute');
    await router.push('/tabs/trajets');
    expect(router.currentRoute.value.name).toBe('trajets');
    await router.push('/tabs/profil');
    expect(router.currentRoute.value.name).toBe('profil');
    await router.push('/tabs/carte');
    expect(router.currentRoute.value.name).toBe('carte');
  });
});
