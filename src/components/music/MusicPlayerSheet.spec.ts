import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { fr } from '@/i18n/fr';
import {
  createMusicPlayer,
  setMusicPlayerForTests,
  type MusicPlayer,
} from '@/composables/useMusicPlayer';
import { MemoryMusicRepository, type MusicRepository } from '@/services/music/musicRepository';
import { createMusicSessionStorage } from '@/services/music/musicSessionStorage';
import { FakeAudioEngine } from '@/services/music/testing';
import {
  TINY_JPEG_BYTES,
  buildId3v2Tag,
  createSilentWavFile,
  id3ApicFrame,
  id3TextFrame,
} from '@/services/music/testingFixtures';
import type { MusicTrack } from '@/types/music';
import MusicPlayerSheet from './MusicPlayerSheet.vue';

function createTestPlayer(repository: MusicRepository = new MemoryMusicRepository()) {
  const engine = new FakeAudioEngine({ durationSeconds: 4 });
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

function wav(
  name: string,
  options: Parameters<typeof createSilentWavFile>[1] = {},
  lastModified?: number,
) {
  const file = createSilentWavFile(name, { durationSeconds: 4, ...options });
  if (lastModified === undefined) return file;
  return new File([file], file.name, {
    type: file.type,
    lastModified,
  });
}

function q<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Élément introuvable : ${selector}`);
  return element;
}

function queryAll<T extends Element>(selector: string): T[] {
  return Array.from(document.querySelectorAll<T>(selector));
}

async function openSheet(player: MusicPlayer) {
  player.openFullPlayer();
  await nextTick();
  await nextTick();
}

function selectFiles(files: File[]) {
  const input = q<HTMLInputElement>('[data-testid="music-file-input"]');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function setSearch(value: string) {
  const input = q<HTMLInputElement>('.music-search-input');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

async function selectSort(value: string) {
  const select = q<HTMLSelectElement>('.music-sort');
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await nextTick();
}

let player: MusicPlayer | null = null;
let engine: FakeAudioEngine | null = null;
let wrapper: VueWrapper | null = null;

beforeEach(() => {
  document.body.innerHTML = '';
  window.localStorage.clear();
});

afterEach(() => {
  document.querySelectorAll('.music-player-backdrop').forEach(node => node.remove());
  document.querySelectorAll('.mini-player').forEach(node => node.remove());
  wrapper?.unmount();
  wrapper = null;
  player?.dispose();
  player = null;
  engine = null;
  setMusicPlayerForTests(null);
  document.body.innerHTML = '';
});

describe('MusicPlayerSheet', () => {
  it('s’ouvre en boîte de dialogue modale accessible et se ferme sans couper la lecture', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    engine = harness.engine;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([
      wav('alpha.wav', { title: 'Alpha', artist: 'Artiste A' }),
      wav('beta.wav', { title: 'Beta', artist: 'Artiste B' }),
    ]);
    await player.play();

    const outside = document.createElement('button');
    outside.textContent = 'extérieur';
    document.body.appendChild(outside);
    outside.focus();

    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    expect(document.querySelector('.music-player-sheet')).toBeNull();

    await openSheet(player);

    const dialog = q<HTMLElement>('.music-player-sheet');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('music-player-title');
    expect(document.getElementById('music-player-title')?.textContent).toBe(fr.music.title);
    expect(document.querySelector('.music-player-backdrop')).not.toBeNull();
    expect(document.activeElement).toBe(dialog);
    expect(dialog.textContent).toContain(fr.music.eyebrow);
    expect(dialog.textContent).toContain(fr.music.localOnlyNotice);

    const closeButton = q<HTMLButtonElement>('.music-close-btn');
    expect(closeButton.getAttribute('aria-label')).toBe(fr.music.closePlayer);
    closeButton.click();
    await nextTick();
    expect(document.querySelector('.music-player-sheet')).toBeNull();
    expect(document.activeElement).toBe(outside);
    expect(player.isPlaying.value).toBe(true);

    await openSheet(player);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.querySelector('.music-player-sheet')).toBeNull();
    expect(player.isPlaying.value).toBe(true);

    await openSheet(player);
    q<HTMLElement>('.music-player-backdrop').click();
    await nextTick();
    expect(document.querySelector('.music-player-sheet')).toBeNull();

    await openSheet(player);
    q<HTMLElement>('.music-player-sheet').click();
    await nextTick();
    expect(document.querySelector('.music-player-sheet')).not.toBeNull();
    expect(player.isPlaying.value).toBe(true);
  });

  it('affiche l’état vide, importe plusieurs fichiers et rapporte les erreurs en français', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    const empty = q<HTMLElement>('.music-empty');
    expect(empty.textContent).toContain(fr.music.emptyTitle);
    expect(empty.textContent).toContain(fr.music.emptyDescription);
    expect(document.querySelector('.music-hint')?.textContent).toContain(fr.music.importHint);
    expect(document.querySelector('.music-local-notice')?.textContent).toBe(
      fr.music.localOnlyNotice,
    );
    expect(document.querySelector('.music-storage-warning')?.textContent).toContain(
      fr.music.storageUnavailable,
    );

    const input = q<HTMLInputElement>('[data-testid="music-file-input"]');
    const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => {});
    q<HTMLButtonElement>('.music-import-btn').click();
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();

    const artworkWav = wav(
      'image.wav',
      {
        durationSeconds: 4,
        id3Tag: buildId3v2Tag([
          id3TextFrame('TIT2', 'Titre image'),
          id3TextFrame('TPE1', 'Artiste image'),
          id3TextFrame('TALB', 'Album image'),
          id3ApicFrame('image/jpeg', TINY_JPEG_BYTES),
        ]),
      },
      1_700_000_000_001,
    );
    const secondWav = wav(
      'second.wav',
      { title: 'Second titre', artist: 'Second artiste', durationSeconds: 4 },
      1_700_000_000_002,
    );
    const unsupported = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'notes.txt', {
      type: 'text/plain',
      lastModified: 1_700_000_000_003,
    });
    const emptyFile = new File([], 'vide.mp3', {
      type: 'audio/mpeg',
      lastModified: 1_700_000_000_004,
    });
    const corrupted = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'faux.wav', {
      type: 'audio/wav',
      lastModified: 1_700_000_000_005,
    });

    selectFiles([artworkWav, secondWav, unsupported, emptyFile, corrupted]);
    await vi.waitFor(() => {
      expect(player!.tracks.value).toHaveLength(2);
      expect(document.querySelectorAll('.music-import-errors li')).toHaveLength(3);
    });
    await flushPromises();
    await nextTick();

    expect(document.querySelector('.music-import-notice')?.textContent).toContain(
      fr.music.importedSummary.replace('{count}', '2'),
    );
    const errors = queryAll<HTMLLIElement>('.music-import-errors li').map(
      li => li.textContent?.trim() ?? '',
    );
    expect(errors).toEqual([
      fr.music.errors.unsupported.replace('{file}', 'notes.txt'),
      fr.music.errors.corrupt.replace('{file}', 'vide.mp3'),
      fr.music.errors.corrupt.replace('{file}', 'faux.wav'),
    ]);
    expect(input.value).toBe('');

    const details = q<HTMLDetailsElement>('.music-import-errors');
    const summary = q<HTMLElement>('.music-import-errors-summary');
    expect(details.open).toBe(false);
    expect(summary.textContent).toContain(
      fr.music.importErrorsSummary.replace('{count}', '3'),
    );
    summary.click();
    await nextTick();
    expect(details.open).toBe(true);
    summary.click();
    await nextTick();
    expect(details.open).toBe(false);

    expect(document.querySelector('.music-now-title')?.textContent).toBe('Titre image');
    expect(document.querySelector('.music-now-artist')?.textContent).toBe('Artiste image');
    expect(document.querySelector('.music-now-album')?.textContent).toBe('Album image');
    expect(q<HTMLImageElement>('.music-artwork-img').src).toContain('data:image/jpeg;base64,');
    expect(queryAll('.music-track-item')).toHaveLength(2);
    expect(document.querySelector('.music-library-count')?.textContent).toContain('2');
    expect(document.querySelector('.music-empty')).toBeNull();
  });

  it('pilote lecture, seek, volume, muet, aléatoire, répétition, atténuation et erreurs', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    engine = harness.engine;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([
      wav(
        'a.wav',
        { title: 'Alpha', artist: 'Artiste A', album: 'Album A', durationSeconds: 4 },
        1_700_000_000_011,
      ),
      wav(
        'b.wav',
        { title: 'Beta', artist: 'Artiste B', album: 'Album B', durationSeconds: 4 },
        1_700_000_000_012,
      ),
    ]);
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    expect(document.querySelector('.music-now-title')?.textContent).toBe('Alpha');
    const times = () => queryAll('.music-time').map(el => el.textContent ?? '');
    expect(times()[0]).toContain('0:00');
    expect(times()[1]).toContain('0:04');

    const seek = q<HTMLInputElement>('.music-seek');
    expect(seek.getAttribute('aria-label')).toBe(fr.music.seekAriaLabel);
    expect(seek.max).toBe('4');

    const playButton = () =>
      q<HTMLButtonElement>('.music-ctrl-btn--play');
    expect(playButton().getAttribute('aria-label')).toBe(fr.music.play);
    playButton().click();
    await flushPromises();
    await nextTick();
    expect(player.isPlaying.value).toBe(true);
    expect(playButton().getAttribute('aria-label')).toBe(fr.music.pause);

    engine!.advance(1);
    await nextTick();
    expect(times()[0]).toContain('0:01');
    expect(times()[1]).toContain('0:03');
    expect(seek.value).toBe('1');

    seek.value = '2';
    seek.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(player.currentTime.value).toBe(2);
    expect(seek.getAttribute('aria-valuetext')).toBe('0:02 / 0:04');

    const controlByLabel = (label: string) =>
      queryAll<HTMLButtonElement>('.music-ctrl-btn').find(
        button => button.getAttribute('aria-label') === label,
      );

    controlByLabel(fr.music.next)!.click();
    await flushPromises();
    await nextTick();
    expect(document.querySelector('.music-now-title')?.textContent).toBe('Beta');
    expect(player.currentTrackId.value).toBe(player.tracks.value[1].id);

    controlByLabel(fr.music.previous)!.click();
    await flushPromises();
    await nextTick();
    expect(document.querySelector('.music-now-title')?.textContent).toBe('Alpha');

    const shuffleButton = controlByLabel(fr.music.shuffleOff)!;
    expect(shuffleButton.getAttribute('aria-pressed')).toBe('false');
    shuffleButton.click();
    await nextTick();
    expect(player.shuffle.value).toBe(true);
    expect(controlByLabel(fr.music.shuffleOn)!.getAttribute('aria-pressed')).toBe('true');

    const repeatButton = () =>
      queryAll<HTMLButtonElement>('.music-ctrl-btn').find(button =>
        (button.getAttribute('aria-label') ?? '').startsWith(fr.music.repeat),
      )!;
    expect(repeatButton().getAttribute('aria-label')).toContain(fr.music.repeatMode.off);
    expect(repeatButton().getAttribute('aria-pressed')).toBe('false');
    repeatButton().click();
    await nextTick();
    expect(repeatButton().getAttribute('aria-label')).toContain(fr.music.repeatMode.all);
    expect(repeatButton().getAttribute('aria-pressed')).toBe('true');
    repeatButton().click();
    await nextTick();
    expect(repeatButton().getAttribute('aria-label')).toContain(fr.music.repeatMode.one);
    repeatButton().click();
    await nextTick();
    expect(repeatButton().getAttribute('aria-label')).toContain(fr.music.repeatMode.off);

    const muteButton = () =>
      queryAll<HTMLButtonElement>('.music-ctrl-btn').find(
        button => button.getAttribute('aria-label') === fr.music.mute,
      )!;
    expect(muteButton().getAttribute('aria-pressed')).toBe('false');
    muteButton().click();
    await nextTick();
    expect(player.muted.value).toBe(true);
    const unmute = queryAll<HTMLButtonElement>('.music-ctrl-btn').find(
      button => button.getAttribute('aria-label') === fr.music.unmute,
    )!;
    expect(unmute.getAttribute('aria-pressed')).toBe('true');
    unmute.click();
    await nextTick();
    expect(player.muted.value).toBe(false);

    const volume = q<HTMLInputElement>('.music-volume-range');
    expect(volume.getAttribute('aria-label')).toBe(fr.music.volumeAriaLabel);
    volume.value = '0.4';
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(player.volume.value).toBeCloseTo(0.4);

    expect(document.querySelector('.music-ducking')).toBeNull();
    player.beginDucking();
    await nextTick();
    expect(document.querySelector('.music-ducking')?.textContent).toContain(fr.music.ducking);
    player.endDucking();
    await nextTick();
    expect(document.querySelector('.music-ducking')).toBeNull();

    playButton().click();
    await nextTick();
    expect(player.isPlaying.value).toBe(false);
    engine!.playError = new Error('autoplay');
    playButton().click();
    await flushPromises();
    await nextTick();
    expect(player.isPlaying.value).toBe(false);
    expect(document.querySelector('.music-error')?.textContent).toContain(
      fr.music.errors.playback.replace('{title}', 'Alpha'),
    );
    engine!.playError = null;
  });

  it('filtre, trie, sélectionne, supprime et efface la bibliothèque en deux temps', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    await player.importFiles([
      wav('z.wav', { title: 'Zèbre', artist: 'Zoé', durationSeconds: 5 }, 1_700_000_000_021),
      wav('a.wav', { title: 'Âne', artist: 'Anne', durationSeconds: 3 }, 1_700_000_000_022),
      wav('m.wav', { title: 'Mule', artist: 'Marc', durationSeconds: 4 }, 1_700_000_000_023),
    ]);
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    const titles = () =>
      queryAll('.music-track-title').map(element => element.textContent?.trim() ?? '');
    expect(titles()).toEqual(['Âne', 'Mule', 'Zèbre']);

    await setSearch('zebre');
    expect(titles()).toEqual(['Zèbre']);
    await setSearch('zzz');
    expect(queryAll('.music-track-item')).toHaveLength(0);
    expect(document.querySelector('.music-empty-search')?.textContent).toBe(
      fr.music.libraryEmptySearch,
    );
    await setSearch('');
    expect(titles()).toEqual(['Âne', 'Mule', 'Zèbre']);

    await selectSort('artist');
    expect(titles()).toEqual(['Âne', 'Mule', 'Zèbre']);
    await selectSort('duration');
    expect(titles()).toEqual(['Âne', 'Mule', 'Zèbre']);

    const muleItem = queryAll<HTMLLIElement>('.music-track-item').find(item =>
      item.textContent?.includes('Mule'),
    )!;
    muleItem.querySelector<HTMLButtonElement>('.music-track-select')!.click();
    await flushPromises();
    await nextTick();
    expect(player.currentTrack.value?.title).toBe('Mule');
    expect(player.isPlaying.value).toBe(true);
    expect(document.querySelector('.music-now-title')?.textContent).toBe('Mule');
    expect(
      document
        .querySelector('.music-track-item--current .music-track-select')
        ?.getAttribute('aria-current'),
    ).toBe('true');

    const deleteButton = queryAll<HTMLButtonElement>('.music-track-delete').find(button =>
      (button.getAttribute('aria-label') ?? '').includes('Mule'),
    )!;
    expect(deleteButton.getAttribute('aria-label')).toBe(
      fr.music.deleteTrack.replace('{title}', 'Mule'),
    );
    deleteButton.click();
    await flushPromises();
    await vi.waitFor(() => expect(player!.tracks.value).toHaveLength(2));
    await nextTick();
    expect(titles()).toEqual(['Âne', 'Zèbre']);
    expect(player.currentTrack.value?.title).toBe('Âne');

    q<HTMLButtonElement>('.music-clear-btn').click();
    await nextTick();
    expect(document.querySelector('.music-clear-confirm')?.textContent).toContain(
      fr.music.clearConfirmTitle,
    );
    expect(document.querySelector('.music-clear-confirm')?.textContent).toContain(
      fr.music.clearConfirmDescription,
    );
    q<HTMLButtonElement>('.music-clear-cancel').click();
    await nextTick();
    expect(document.querySelector('.music-clear-confirm')).toBeNull();
    expect(player.tracks.value).toHaveLength(2);

    q<HTMLButtonElement>('.music-clear-btn').click();
    await nextTick();
    q<HTMLButtonElement>('.music-clear-confirm-btn').click();
    await flushPromises();
    await nextTick();
    expect(player.tracks.value).toEqual([]);
    expect(document.querySelector('.music-clear-confirm')).toBeNull();
    expect(document.querySelector('.music-empty')?.textContent).toContain(fr.music.emptyTitle);
  });

  it('affiche les morceaux introuvables et masque l’alerte de stockage si persistant', async () => {
    const base = new MemoryMusicRepository();
    const persistentRepository: MusicRepository = {
      persistent: true,
      loadAll: () => base.loadAll(),
      save: entry => base.save(entry),
      remove: id => base.remove(id),
      clear: () => base.clear(),
    };
    const missingTrack: MusicTrack = {
      id: 'absent',
      fingerprint: 'fp-absent',
      title: 'Disparu',
      artist: '',
      album: '',
      durationSeconds: 12,
      artworkDataUrl: null,
      fileName: 'disparu.wav',
      mimeType: 'audio/wav',
      fileSize: 120,
      importedAt: 1,
    };
    await persistentRepository.save({ track: missingTrack, audio: null });
    const harness = createTestPlayer(persistentRepository);
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    expect(document.querySelector('.music-storage-warning')).toBeNull();
    expect(document.querySelector('.music-missing')?.textContent).toContain(fr.music.missingFile);
    expect(document.querySelector('.music-track-missing')?.textContent).toContain(
      fr.music.missingFile,
    );
    expect(document.querySelector('.music-now-artist')?.textContent).toBe(
      fr.music.unknownArtist,
    );

    q<HTMLButtonElement>('.music-ctrl-btn--play').click();
    await flushPromises();
    await nextTick();
    expect(player.isPlaying.value).toBe(false);
    expect(document.querySelector('.music-error')?.textContent).toContain(
      fr.music.errors.playback.replace('{title}', 'Disparu'),
    );

    q<HTMLButtonElement>('.music-track-delete').click();
    await flushPromises();
    await vi.waitFor(() => expect(player!.tracks.value).toHaveLength(0));
    await nextTick();
    expect(document.querySelector('.music-empty')).not.toBeNull();
  });

  it('replie le résumé des erreurs à chaque nouvel import et à la réouverture de la modale', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    const firstBad = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'faux1.wav', {
      type: 'audio/wav',
      lastModified: 1,
    });
    const secondBad = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'faux2.wav', {
      type: 'audio/wav',
      lastModified: 2,
    });
    await player.importFiles([firstBad]);
    await nextTick();
    let details = q<HTMLDetailsElement>('.music-import-errors');
    expect(details.open).toBe(false);
    expect(q<HTMLElement>('.music-import-errors-summary').textContent).toContain(
      fr.music.importErrorsSummary.replace('{count}', '1'),
    );

    q<HTMLElement>('.music-import-errors-summary').click();
    await nextTick();
    expect(details.open).toBe(true);

    await player.importFiles([secondBad]);
    await nextTick();
    details = q<HTMLDetailsElement>('.music-import-errors');
    expect(details.open).toBe(false);
    expect(queryAll('.music-import-errors li').map(li => li.textContent?.trim())).toEqual([
      fr.music.errors.corrupt.replace('{file}', 'faux2.wav'),
    ]);

    q<HTMLElement>('.music-import-errors-summary').click();
    await nextTick();
    expect(details.open).toBe(true);
    q<HTMLButtonElement>('.music-close-btn').click();
    await nextTick();
    await openSheet(player);
    expect(q<HTMLDetailsElement>('.music-import-errors').open).toBe(false);
  });

  it('affiche les métadonnées longues sans troncature et garde tous les morceaux listés', async () => {
    const harness = createTestPlayer();
    player = harness.player;
    setMusicPlayerForTests(player);
    await player.init();
    const title =
      'Titre interminable pour vérifier le retour à la ligne SansAucunEspaceSupercalifragilisticexpialidocious';
    const artist =
      'Artiste au nom tout aussi interminable avec plusieurs mots pour tester la largeur du téléphone';
    const album = 'Album référence avec un libellé très long qui ne doit jamais déborder de l’écran';
    await player.importFiles([
      wav('long.wav', { title, artist, album, durationSeconds: 4 }, 1_700_000_000_031),
      wav('court.wav', { title: 'Court', artist: 'Artiste B', durationSeconds: 4 }, 1_700_000_000_032),
    ]);
    wrapper = mount(MusicPlayerSheet, { attachTo: document.body });
    await openSheet(player);

    expect(document.querySelector('.music-now-title')?.textContent).toBe(title);
    expect(document.querySelector('.music-now-artist')?.textContent).toBe(artist);
    expect(document.querySelector('.music-now-album')?.textContent).toBe(album);

    const items = queryAll<HTMLLIElement>('.music-track-item');
    expect(items).toHaveLength(2);
    const longItem = items.find(item => item.textContent?.includes(title))!;
    expect(longItem.querySelector('.music-track-title')?.textContent).toBe(title);
    expect(longItem.querySelector('.music-track-sub')?.textContent).toContain(artist);
    expect(longItem.querySelector('.music-track-sub')?.textContent).toContain(album);
    expect(longItem.querySelector('.music-track-duration')?.textContent).toContain('0:04');
    expect(longItem.querySelector('.music-track-delete')).not.toBeNull();
    expect(document.querySelector('.music-library-count')?.textContent).toContain('2');
  });
});
