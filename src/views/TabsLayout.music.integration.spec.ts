import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from '@ionic/vue-router';
import { flushPromises, mount } from '@vue/test-utils';
import { IonApp, IonRouterOutlet, IonicVue } from '@ionic/vue';
import { nextTick } from 'vue';
import { routes } from '@/router';
import { fr } from '@/i18n/fr';
import {
  createMusicPlayer,
  setMusicPlayerForTests,
  type MusicPlayer,
} from '@/composables/useMusicPlayer';
import { MemoryMusicRepository } from '@/services/music/musicRepository';
import { createMusicSessionStorage } from '@/services/music/musicSessionStorage';
import { FakeAudioEngine } from '@/services/music/testing';
import type { MusicTrack } from '@/types/music';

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

const storedTrack: MusicTrack = {
  id: 'track-balade',
  fingerprint: 'balade.wav::3::1',
  title: 'Balade nocturne',
  artist: 'Artiste test',
  album: '',
  durationSeconds: 4,
  artworkDataUrl: null,
  fileName: 'balade.wav',
  mimeType: 'audio/wav',
  fileSize: 3,
  importedAt: 1,
};

let player: MusicPlayer | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  player?.dispose();
  player = null;
  setMusicPlayerForTests(null);
  document.body.innerHTML = '';
});

describe('TabsLayout avec lecteur musical (intégration)', () => {
  it('affiche le mini-lecteur au-dessus des 5 onglets, ouvre la modale et le garde sur tous les onglets', async () => {
    const repository = new MemoryMusicRepository();
    await repository.save({
      track: storedTrack,
      audio: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }),
    });
    const engine = new FakeAudioEngine({ durationSeconds: 4 });
    player = createMusicPlayer({
      engine,
      repository,
      sessionStorage: createMusicSessionStorage({ storage: null }),
      createObjectURL: () => 'blob:balade',
      revokeObjectURL: () => {},
    });
    setMusicPlayerForTests(player);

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
    await nextTick();
    expect(player.initialized.value).toBe(true);

    const tabButtons = wrapper.findAll('ion-tab-button');
    expect(tabButtons).toHaveLength(5);
    const tabLabels = tabButtons.map(button => button.text().trim());
    expect(tabLabels).toEqual([
      fr.tabs.map,
      fr.tabs.explore,
      fr.tabs.community,
      fr.tabs.trips,
      fr.tabs.profile,
    ]);

    const mini = wrapper.find('.mini-player');
    expect(mini.exists()).toBe(true);
    expect(mini.text()).toContain('Balade nocturne');
    expect(mini.text()).toContain('Artiste test');
    expect(mini.find('.mini-player-progress').attributes('role')).toBe('progressbar');

    const tabBar = wrapper.find('ion-tab-bar');
    expect(tabBar.exists()).toBe(true);
    const position = mini.element.compareDocumentPosition(tabBar.element);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mini.element.closest('.map-stage')).toBeNull();
    expect(wrapper.find('.map-stage').exists()).toBe(true);
    expect(wrapper.find('.map-stage').element.contains(mini.element)).toBe(false);

    await mini.find('.mini-player-open').trigger('click');
    await nextTick();
    const sheet = document.querySelector('.music-player-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet?.getAttribute('role')).toBe('dialog');
    expect(sheet?.textContent).toContain(fr.music.title);
    expect(sheet?.textContent).toContain('Balade nocturne');
    expect(document.body.contains(sheet!)).toBe(true);
    expect(wrapper.element.contains(sheet!)).toBe(false);

    document.querySelector<HTMLButtonElement>('.music-close-btn')?.click();
    await nextTick();
    expect(document.querySelector('.music-player-sheet')).toBeNull();

    await router.push('/tabs/profil');
    await flushPromises();
    await nextTick();
    expect(router.currentRoute.value.name).toBe('profil');
    expect(wrapper.find('.mini-player').exists()).toBe(true);
    expect(wrapper.findAll('ion-tab-button')).toHaveLength(5);

    await wrapper.find('.mini-player-btn--primary').trigger('click');
    await flushPromises();
    expect(engine.playCalls).toBe(1);
    expect(player.isPlaying.value).toBe(true);
  });

  it('conserve un titre et un artiste très longs dans le mini-lecteur avec toujours 5 onglets', async () => {
    const longTitle =
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious';
    const longArtist =
      'Artiste au nom tout aussi interminable avec plusieurs mots pour tester la largeur du téléphone';
    const longAlbum = 'Album référence avec un libellé très long qui ne doit jamais déborder de l’écran';
    const repository = new MemoryMusicRepository();
    await repository.save({
      track: {
        ...storedTrack,
        id: 'track-long',
        fingerprint: 'long.wav::3::2',
        title: longTitle,
        artist: longArtist,
        album: longAlbum,
        fileName: 'long.wav',
      },
      audio: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }),
    });
    const engine = new FakeAudioEngine({ durationSeconds: 4 });
    player = createMusicPlayer({
      engine,
      repository,
      sessionStorage: createMusicSessionStorage({ storage: null }),
      createObjectURL: () => 'blob:long',
      revokeObjectURL: () => {},
    });
    setMusicPlayerForTests(player);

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
    await nextTick();
    await flushPromises();
    await nextTick();

    const mini = wrapper.find('.mini-player');
    expect(mini.exists()).toBe(true);
    expect(mini.find('.mini-player-title').text()).toBe(longTitle);
    expect(mini.find('.mini-player-artist').text()).toBe(longArtist);
    expect(wrapper.findAll('ion-tab-button')).toHaveLength(5);
    const tabBar = wrapper.find('ion-tab-bar');
    const position = mini.element.compareDocumentPosition(tabBar.element);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await router.push('/tabs/profil');
    await flushPromises();
    await nextTick();
    expect(wrapper.findAll('ion-tab-button')).toHaveLength(5);
    expect(wrapper.find('.mini-player').exists()).toBe(true);
    expect(wrapper.find('.mini-player-title').text()).toBe(longTitle);
  });

  it('n’affiche aucun mini-lecteur quand la bibliothèque est vide et garde 5 onglets', async () => {
    const engine = new FakeAudioEngine();
    player = createMusicPlayer({
      engine,
      repository: new MemoryMusicRepository(),
      sessionStorage: createMusicSessionStorage({ storage: null }),
      createObjectURL: () => 'blob:vide',
      revokeObjectURL: () => {},
    });
    setMusicPlayerForTests(player);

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
    await nextTick();

    expect(player.initialized.value).toBe(true);
    expect(wrapper.find('.mini-player').exists()).toBe(false);
    expect(wrapper.findAll('ion-tab-button')).toHaveLength(5);
  });
});
