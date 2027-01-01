import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { fr } from '@/i18n/fr';
import { createMusicPlayer, setMusicPlayerForTests, type MusicPlayer } from '@/composables/useMusicPlayer';
import { MemoryMusicRepository } from '@/services/music/musicRepository';
import { createMusicSessionStorage } from '@/services/music/musicSessionStorage';
import { FakeAudioEngine } from '@/services/music/testing';
import { createSilentWavFile } from '@/services/music/testingFixtures';
import MiniMusicPlayer from './MiniMusicPlayer.vue';

function createTestPlayer() {
  const engine = new FakeAudioEngine({ durationSeconds: 4 });
  const repository = new MemoryMusicRepository();
  let urlCounter = 0;
  const player = createMusicPlayer({
    engine,
    repository,
    sessionStorage: createMusicSessionStorage({ storage: null }),
    createObjectURL: () => `blob:test-${++urlCounter}`,
    revokeObjectURL: () => {},
  });
  return { player, engine, repository };
}

function wav(name: string, options: Parameters<typeof createSilentWavFile>[1] = {}) {
  return createSilentWavFile(name, { durationSeconds: 4, ...options });
}

let player: MusicPlayer | null = null;
let engine: FakeAudioEngine | null = null;
let wrapper: VueWrapper | null = null;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  player?.dispose();
  player = null;
  engine = null;
  setMusicPlayerForTests(null);
});

describe('MiniMusicPlayer', () => {
  it('reste masqué sans morceau courant', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();

    wrapper = mount(MiniMusicPlayer);
    expect(wrapper.find('.mini-player').exists()).toBe(false);
  });

  it('affiche piste, artiste, progression et contrôle la lecture', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    engine = harness.engine;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([
      wav('alpha.wav', { title: 'Alpha', artist: 'Artiste A' }),
      wav('beta.wav', { title: 'Beta', artist: 'Artiste B' }),
    ]);

    wrapper = mount(MiniMusicPlayer);
    const mini = wrapper.find('.mini-player');
    expect(mini.exists()).toBe(true);
    expect(mini.attributes('role')).toBe('region');
    expect(mini.attributes('aria-label')).toBe(fr.music.miniPlayerAriaLabel);
    expect(mini.attributes('data-ducking')).toBe('false');
    expect(wrapper.find('.mini-player-title').text()).toBe('Alpha');
    expect(wrapper.find('.mini-player-artist').text()).toBe('Artiste A');
    expect(wrapper.find('.mini-player-artwork img').exists()).toBe(false);

    const progress = wrapper.find('.mini-player-progress');
    expect(progress.attributes('role')).toBe('progressbar');
    expect(progress.attributes('aria-valuemin')).toBe('0');
    expect(progress.attributes('aria-valuemax')).toBe('100');
    expect(progress.attributes('aria-valuenow')).toBe('0');
    expect(progress.attributes('aria-valuetext')).toContain('Alpha');

    const openButton = wrapper.find('.mini-player-open');
    expect(openButton.attributes('aria-label')).toContain(fr.music.openFullPlayer);
    expect(openButton.attributes('aria-label')).toContain('Alpha');
    await openButton.trigger('click');
    expect(wrapper.emitted('open')).toHaveLength(1);

    const playButton = wrapper.find('.mini-player-btn--primary');
    expect(playButton.attributes('aria-label')).toBe(fr.music.play);
    await playButton.trigger('click');
    expect(player.isPlaying.value).toBe(true);
    expect(playButton.attributes('aria-label')).toBe(fr.music.pause);
    expect(playButton.attributes('title')).toBe(fr.music.pause);

    engine!.advance(1);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.mini-player-progress').attributes('aria-valuenow')).toBe('25');
    expect(wrapper.find('.mini-player-progress-fill').attributes('style')).toContain('width: 25%');

    const nextButton = wrapper.find('.mini-player-btn:not(.mini-player-btn--primary)');
    expect(nextButton.attributes('aria-label')).toBe(fr.music.next);
    await nextButton.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.mini-player-title').text()).toBe('Beta');
    expect(wrapper.find('.mini-player-artist').text()).toBe('Artiste B');

    await playButton.trigger('click');
    expect(player.isPlaying.value).toBe(false);
    expect(wrapper.find('.mini-player-btn--primary').attributes('aria-label')).toBe(fr.music.play);
  });

  it('affiche la pochette, l’artiste inconnu et l’indicateur d’atténuation', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([wav('sans-tag.wav')]);
    player.tracks.value[0].artworkDataUrl = 'data:image/png;base64,AAAA';
    await player.play();

    wrapper = mount(MiniMusicPlayer);
    expect(wrapper.find('.mini-player-artwork img').attributes('src')).toBe(
      'data:image/png;base64,AAAA',
    );
    expect(wrapper.find('.mini-player-artist').text()).toBe(fr.music.unknownArtist);

    player.beginDucking();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.mini-player').attributes('data-ducking')).toBe('true');
    expect(wrapper.find('.mini-player').classes()).toContain('mini-player--ducking');
    expect(wrapper.find('.mini-player-ducking').text()).toContain(fr.music.ducking);

    player.endDucking();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.mini-player').attributes('data-ducking')).toBe('false');
    expect(wrapper.find('.mini-player-ducking').exists()).toBe(false);
  });

  it('utilise le nom de fichier comme titre de repli', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([wav('Mon%20morceau.wav', { omitInfo: true })]);
    player.tracks.value[0].title = '';
    player.tracks.value[0].fileName = 'Mon morceau.wav';

    wrapper = mount(MiniMusicPlayer);
    expect(wrapper.find('.mini-player-title').text()).toBe('Mon morceau.wav');
  });

  it('conserve intégralement un titre et un artiste très longs dans le mini-lecteur', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    const longTitle =
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious';
    const longArtist =
      'Artiste au nom tout aussi interminable avec plusieurs mots pour tester la largeur du téléphone';
    await player.importFiles([wav('long.wav', { title: longTitle, artist: longArtist })]);

    wrapper = mount(MiniMusicPlayer);
    expect(wrapper.find('.mini-player-title').text()).toBe(longTitle);
    expect(wrapper.find('.mini-player-artist').text()).toBe(longArtist);
    expect(wrapper.find('.mini-player').text()).toContain(longTitle);
  });
});
