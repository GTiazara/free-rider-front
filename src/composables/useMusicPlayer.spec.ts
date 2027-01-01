import { describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { fr } from '@/i18n/fr';
import type { MusicTrack } from '@/types/music';
import type { MediaSessionAdapter, MediaSessionHandlers, MediaSessionMetadata } from '@/services/music/mediaSession';
import { MemoryMusicRepository, type MusicRepository } from '@/services/music/musicRepository';
import { createMusicSessionStorage, MUSIC_SESSION_STORAGE_KEY } from '@/services/music/musicSessionStorage';
import { FakeAudioEngine } from '@/services/music/testing';
import { createSilentWavFile } from '@/services/music/testingFixtures';
import { createMusicPlayer } from './useMusicPlayer';

function makeStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: key => (entries.has(key) ? entries.get(key)! : null),
    key: index => [...entries.keys()][index] ?? null,
    removeItem: key => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, String(value));
    },
  };
}

interface HarnessOptions {
  repository?: MusicRepository;
  storage?: Storage;
  engine?: FakeAudioEngine;
  random?: () => number;
}

function createHarness(options: HarnessOptions = {}) {
  const repository = options.repository ?? new MemoryMusicRepository();
  const storage = options.storage ?? makeStorage();
  const engine = options.engine ?? new FakeAudioEngine({ durationSeconds: 4 });
  const sessionStorage = createMusicSessionStorage({ storage, throttleMs: 0 });
  const mediaUpdates: Array<{
    metadata: MediaSessionMetadata | null;
    playbackState: string;
  }> = [];
  let mediaHandlers: MediaSessionHandlers | null = null;
  const mediaSession: MediaSessionAdapter = {
    supported: true,
    update: vi.fn((metadata, playbackState) => {
      mediaUpdates.push({ metadata: metadata ? { ...metadata } : null, playbackState });
    }),
    setHandlers: vi.fn(handlers => {
      mediaHandlers = handlers;
    }),
    clear: vi.fn(),
  };
  let idCounter = 0;
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const player = createMusicPlayer({
    engine,
    repository,
    sessionStorage,
    mediaSession,
    createObjectURL: () => {
      const url = `blob:music-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    },
    revokeObjectURL: url => {
      revokedUrls.push(url);
    },
    createId: () => `track-${++idCounter}`,
    random: options.random ?? (() => 0),
    now: () => 1_700_000_000_000 + idCounter,
  });
  return {
    player,
    repository,
    storage,
    engine,
    mediaUpdates,
    mediaSession,
    getMediaHandlers: () => mediaHandlers,
    createdUrls,
    revokedUrls,
  };
}

function wav(name: string, title?: string, extra: Parameters<typeof createSilentWavFile>[1] = {}) {
  return createSilentWavFile(name, { durationSeconds: 4, title, ...extra });
}

describe('createMusicPlayer - initialisation et import', () => {
  it('démarre avec une bibliothèque vide et des valeurs par défaut', async () => {
    const { player, engine, mediaSession, getMediaHandlers } = createHarness();
    await player.init();
    await player.init();
    expect(player.initialized.value).toBe(true);
    expect(player.tracks.value).toEqual([]);
    expect(player.currentTrackId.value).toBeNull();
    expect(player.isPlaying.value).toBe(false);
    expect(player.volume.value).toBe(1);
    expect(player.muted.value).toBe(false);
    expect(player.shuffle.value).toBe(false);
    expect(player.repeat.value).toBe('off');
    expect(player.ducking.value).toBe(false);
    expect(player.persistent.value).toBe(false);
    expect(mediaSession.setHandlers).toHaveBeenCalledTimes(1);
    expect(getMediaHandlers()).not.toBeNull();
    expect(engine.loadCalls).toBe(0);
  });

  it('importe plusieurs fichiers, lit les tags et sélectionne le premier en pause', async () => {
    const { player, repository, engine, mediaUpdates, storage } = createHarness();
    await player.init();
    await player.importFiles([
      wav('alpha.wav', 'Alpha', {
        artist: 'Artiste A',
        album: 'Album A',
        durationSeconds: 4,
      }),
      wav('beta.wav'),
    ]);

    expect(player.importing.value).toBe(false);
    expect(player.tracks.value).toHaveLength(2);
    expect(player.importErrors.value).toEqual([]);
    expect(player.importNotice.value).toBe('2 morceau(x) importé(s).');
    const [first, second] = player.tracks.value;
    expect(first).toMatchObject({
      title: 'Alpha',
      artist: 'Artiste A',
      album: 'Album A',
      fileName: 'alpha.wav',
      mimeType: 'audio/wav',
      durationSeconds: 4,
    });
    expect(first.artworkDataUrl).toBeNull();
    expect(second.title).toBe('beta');
    expect(second.artist).toBe('');
    expect(player.currentTrackId.value).toBe(first.id);
    expect(player.currentTrack.value?.id).toBe(first.id);
    expect(player.isPlaying.value).toBe(false);
    expect(engine.loadCalls).toBe(1);
    expect(engine.playCalls).toBe(0);
    expect(engine.paused()).toBe(true);
    expect((await repository.loadAll()).map(entry => entry.track.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(mediaUpdates.at(-1)?.metadata?.title).toBe('Alpha');
    expect(mediaUpdates.at(-1)?.playbackState).toBe('paused');
    const sessionRaw = JSON.parse(storage.getItem(MUSIC_SESSION_STORAGE_KEY)!);
    expect(sessionRaw.state).toMatchObject({
      currentTrackId: first.id,
      positionSeconds: 0,
      volume: 1,
      muted: false,
      shuffle: false,
      repeat: 'off',
    });
  });

  it('signale les fichiers non pris en charge, vides, corrompus ou en double sans bloquer les autres', async () => {
    const { player } = createHarness();
    await player.init();
    const valid = wav('valide.wav', 'Valide');
    const empty = new File([], 'vide.mp3', { type: 'audio/mpeg' });
    const text = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'notes.txt', {
      type: 'text/plain',
    });
    const corrupted = new File([Uint8Array.from([98, 111, 110, 106, 111, 117, 114])], 'faux.wav', {
      type: 'audio/wav',
    });

    await player.importFiles([valid, empty, text, corrupted, valid]);
    expect(player.tracks.value).toHaveLength(1);
    expect(player.importNotice.value).toBe('1 morceau(x) importé(s).');
    expect(player.importErrors.value).toEqual([
      { fileName: 'vide.mp3', code: 'corrupt' },
      { fileName: 'notes.txt', code: 'unsupported' },
      { fileName: 'faux.wav', code: 'corrupt' },
      { fileName: 'valide.wav', code: 'duplicate' },
    ]);

    await player.importFiles([]);
    expect(player.importNotice.value).toBe(fr.music.importEmpty);
    expect(player.importErrors.value).toEqual([]);
  });

  it('signale un échec d’écriture du stockage local pour le fichier concerné', async () => {
    const failingRepository: MusicRepository = {
      persistent: true,
      loadAll: async () => [],
      save: async () => {
        throw new Error('quota');
      },
      remove: async () => {},
      clear: async () => {},
    };
    const { player } = createHarness({ repository: failingRepository });
    await player.init();
    expect(player.persistent.value).toBe(true);
    await player.importFiles([wav('quota.wav', 'Quota')]);
    expect(player.tracks.value).toEqual([]);
    expect(player.importErrors.value).toEqual([{ fileName: 'quota.wav', code: 'storage' }]);
    expect(player.importNotice.value).toBeNull();
  });
});

describe('createMusicPlayer - lecture et file', () => {
  async function setupThree() {
    const harness = createHarness();
    await harness.player.init();
    await harness.player.importFiles([
      wav('a.wav', 'A'),
      wav('b.wav', 'B'),
      wav('c.wav', 'C'),
    ]);
    return harness;
  }

  it('lit, met en pause et reprend avec mise à jour de la position et de Media Session', async () => {
    const { player, engine, mediaUpdates, revokedUrls, createdUrls } = await setupThree();
    const [a, b] = player.tracks.value;
    await player.play();
    expect(player.isPlaying.value).toBe(true);
    expect(engine.playCalls).toBe(1);
    expect(engine.src).toBe(createdUrls[0]);
    expect(mediaUpdates.at(-1)?.playbackState).toBe('playing');
    expect(mediaUpdates.at(-1)?.metadata?.title).toBe('A');

    engine.advance(1.5);
    expect(player.currentTime.value).toBeCloseTo(1.5);
    expect(player.duration.value).toBe(4);

    player.pause();
    expect(player.isPlaying.value).toBe(false);
    expect(engine.paused()).toBe(true);
    expect(mediaUpdates.at(-1)?.playbackState).toBe('paused');

    await player.togglePlay();
    expect(player.isPlaying.value).toBe(true);
    await player.togglePlay();
    expect(player.isPlaying.value).toBe(false);

    await player.selectTrack(b.id);
    expect(player.currentTrackId.value).toBe(b.id);
    expect(player.isPlaying.value).toBe(true);
    expect(engine.loadCalls).toBe(2);
    expect(revokedUrls).toEqual([createdUrls[0]]);
    expect(player.currentTime.value).toBe(0);
    expect(player.tracks.value[0].id).toBe(a.id);
  });

  it('enchaîne les morceaux et applique répétition aucune, tout et piste', async () => {
    const { player, engine } = await setupThree();
    const [a, b, c] = player.tracks.value;
    await player.selectTrack(b.id);
    expect(player.currentTrackId.value).toBe(b.id);

    await player.next();
    expect(player.currentTrackId.value).toBe(c.id);
    await player.next();
    expect(player.currentTrackId.value).toBe(c.id);

    // Fin de file sans répétition : arrêt et retour au début.
    engine.advance(4);
    await flushPromises();
    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTrackId.value).toBe(c.id);
    expect(player.currentTime.value).toBe(0);

    // Répétition piste : le morceau courant est rejoué.
    player.setRepeat('one');
    await player.selectTrack(a.id);
    const playCallsBefore = engine.playCalls;
    engine.advance(4);
    await flushPromises();
    expect(player.currentTrackId.value).toBe(a.id);
    expect(player.isPlaying.value).toBe(true);
    expect(engine.playCalls).toBe(playCallsBefore + 1);
    expect(player.currentTime.value).toBe(0);

    // Répétition tout : retour au premier morceau.
    player.setRepeat('all');
    await player.selectTrack(c.id);
    engine.advance(4);
    await flushPromises();
    expect(player.isPlaying.value).toBe(true);
    expect(player.currentTrackId.value).toBe(a.id);

    player.setRepeat('off');
    player.cycleRepeat();
    expect(player.repeat.value).toBe('all');
    player.cycleRepeat();
    expect(player.repeat.value).toBe('one');
    player.cycleRepeat();
    expect(player.repeat.value).toBe('off');
    player.setRepeat('invalide' as never);
    expect(player.repeat.value).toBe('off');
  });

  it('gère précédent (retour au début après 3 s sinon piste précédente) et lecture en pause', async () => {
    const { player, engine } = await setupThree();
    const [a, b] = player.tracks.value;
    await player.selectTrack(b.id);
    engine.advance(2);
    await player.previous();
    expect(player.currentTrackId.value).toBe(a.id);
    expect(player.isPlaying.value).toBe(true);

    await player.selectTrack(b.id);
    engine.advance(3.5);
    await player.previous();
    expect(player.currentTrackId.value).toBe(b.id);
    expect(player.currentTime.value).toBe(0);
    expect(engine.currentTime()).toBe(0);

    player.pause();
    engine.seek(1);
    await player.previous();
    expect(player.currentTrackId.value).toBe(a.id);
    expect(player.isPlaying.value).toBe(false);

    // Précédent depuis le premier sans répétition reste sur le premier.
    await player.previous();
    expect(player.currentTrackId.value).toBe(a.id);
  });

  it('applique un ordre aléatoire déterministe qui conserve le morceau courant en tête', async () => {
    const { player, engine } = await setupThree();
    const [a, b, c] = player.tracks.value;
    await player.selectTrack(b.id);
    player.toggleShuffle();
    expect(player.shuffle.value).toBe(true);
    expect(player.order.value).toEqual([b.id, c.id, a.id]);

    await player.next();
    expect(player.currentTrackId.value).toBe(c.id);
    await player.next();
    expect(player.currentTrackId.value).toBe(a.id);
    await player.previous();
    expect(player.currentTrackId.value).toBe(c.id);

    player.toggleShuffle();
    expect(player.shuffle.value).toBe(false);
    expect(player.order.value).toEqual([a.id, b.id, c.id]);
    engine.pause();
    expect(player.isPlaying.value).toBe(false);
  });

  it('borne le seek, gère volume, muet et atténuation sans mettre en pause', async () => {
    const { player, engine, storage } = await setupThree();
    const [a] = player.tracks.value;
    await player.selectTrack(a.id);
    expect(player.isPlaying.value).toBe(true);

    player.seek(2);
    expect(player.currentTime.value).toBe(2);
    expect(engine.currentTime()).toBe(2);
    player.seek(99);
    expect(player.currentTime.value).toBe(4);
    player.seek(-4);
    expect(player.currentTime.value).toBe(0);
    player.seek(Number.NaN);
    expect(player.currentTime.value).toBe(0);

    player.setVolume(0.5);
    expect(player.volume.value).toBe(0.5);
    expect(engine.volume).toBe(0.5);
    player.setVolume(2);
    expect(player.volume.value).toBe(1);
    player.setVolume(-1);
    expect(player.volume.value).toBe(0);
    player.setVolume(0.8);
    expect(engine.volume).toBe(0.8);

    player.setMuted(true);
    expect(player.muted.value).toBe(true);
    expect(engine.muted).toBe(true);
    expect(engine.volume).toBe(0);
    player.toggleMute();
    expect(engine.muted).toBe(false);
    expect(engine.volume).toBe(0.8);

    const pauseCalls = engine.pauseCalls;
    const playCalls = engine.playCalls;
    player.beginDucking();
    player.beginDucking();
    expect(player.ducking.value).toBe(true);
    expect(engine.volume).toBeCloseTo(0.2);
    expect(engine.pauseCalls).toBe(pauseCalls);
    expect(engine.playCalls).toBe(playCalls);
    expect(player.isPlaying.value).toBe(true);

    player.setVolume(0.4);
    expect(engine.volume).toBeCloseTo(0.1);
    player.setMuted(true);
    player.endDucking();
    expect(player.ducking.value).toBe(false);
    expect(engine.volume).toBe(0);
    player.setMuted(false);
    expect(engine.volume).toBe(0.4);
    player.endDucking();
    expect(engine.volume).toBe(0.4);

    const saved = JSON.parse(storage.getItem(MUSIC_SESSION_STORAGE_KEY)!);
    expect(saved.version).toBe(1);
    expect(saved.state).toMatchObject({
      currentTrackId: player.currentTrackId.value,
      positionSeconds: 0,
      volume: 0.4,
      muted: false,
      shuffle: false,
      repeat: 'off',
    });
  });

  it('sélectionne le premier morceau si play est demandé sans courant et ignore sans bibliothèque', async () => {
    const { player, engine } = createHarness();
    await player.init();
    await player.play();
    expect(engine.playCalls).toBe(0);

    await player.importFiles([wav('seul.wav', 'Seul')]);
    player.pause();
    await player.play();
    expect(player.isPlaying.value).toBe(true);
    expect(player.currentTrack.value?.title).toBe('Seul');
  });
});

describe('createMusicPlayer - persistance, suppression et erreurs', () => {
  it('restaure la bibliothèque, la dernière piste, la position et les préférences', async () => {
    const repository = new MemoryMusicRepository();
    const storage = makeStorage();
    const first = createHarness({ repository, storage });
    await first.player.init();
    await first.player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B')]);
    const [a, b] = first.player.tracks.value;
    await first.player.selectTrack(b.id);
    first.engine.advance(1.5);
    first.player.setVolume(0.4);
    first.player.setRepeat('all');
    first.player.toggleShuffle();
    first.player.pause();
    first.player.dispose();

    const second = createHarness({ repository, storage });
    await second.player.init();
    expect(second.player.tracks.value.map(track => track.id)).toEqual([a.id, b.id]);
    expect(second.player.currentTrackId.value).toBe(b.id);
    expect(second.player.isPlaying.value).toBe(false);
    expect(second.player.currentTime.value).toBeCloseTo(1.5);
    expect(second.player.duration.value).toBe(4);
    expect(second.player.volume.value).toBe(0.4);
    expect(second.player.repeat.value).toBe('all');
    expect(second.player.shuffle.value).toBe(true);
    expect(second.player.order.value[0]).toBe(b.id);
    expect(second.engine.playCalls).toBe(0);
    expect(second.engine.loadCalls).toBe(1);
    expect(second.engine.paused()).toBe(true);
    expect(second.mediaUpdates.at(-1)?.playbackState).toBe('paused');

    // La lecture reprend là où elle s'était arrêtée.
    await second.player.play();
    expect(second.player.isPlaying.value).toBe(true);
    expect(second.engine.currentTime()).toBeCloseTo(1.5);
  });

  it('démarre avec les valeurs par défaut si la session est corrompue ou inconnue', async () => {
    const repository = new MemoryMusicRepository();
    const storage = makeStorage();
    const first = createHarness({ repository, storage });
    await first.player.init();
    await first.player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B')]);
    const [a] = first.player.tracks.value;

    storage.setItem(MUSIC_SESSION_STORAGE_KEY, '{corrompu');
    const second = createHarness({ repository, storage });
    await second.player.init();
    expect(second.player.tracks.value).toHaveLength(2);
    expect(second.player.currentTrackId.value).toBe(a.id);
    expect(second.player.currentTime.value).toBe(0);
    expect(second.player.volume.value).toBe(1);
    expect(second.player.repeat.value).toBe('off');
    expect(storage.getItem(MUSIC_SESSION_STORAGE_KEY)).toBeNull();

    storage.setItem(
      MUSIC_SESSION_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        state: {
          currentTrackId: 'inconnu',
          positionSeconds: 3,
          volume: 0.7,
          muted: false,
          shuffle: false,
          repeat: 'one',
        },
      }),
    );
    const third = createHarness({ repository, storage });
    await third.player.init();
    expect(third.player.currentTrackId.value).toBe(a.id);
    expect(third.player.currentTime.value).toBe(0);
    expect(third.player.volume.value).toBe(0.7);
    expect(third.player.repeat.value).toBe('one');
  });

  it('supprime un morceau et sélectionne le suivant si le courant est retiré', async () => {
    const { player, repository, engine, mediaUpdates, mediaSession } = createHarness();
    await player.init();
    await player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B'), wav('c.wav', 'C')]);
    const [a, b, c] = player.tracks.value;
    await player.selectTrack(b.id);
    engine.advance(1);

    await player.removeTrack(b.id);
    expect(player.tracks.value.map(track => track.id)).toEqual([a.id, c.id]);
    expect(player.currentTrackId.value).toBe(c.id);
    expect(player.isPlaying.value).toBe(false);
    expect(player.currentTime.value).toBe(0);
    expect(engine.paused()).toBe(true);
    expect((await repository.loadAll()).map(entry => entry.track.id)).toEqual([a.id, c.id]);
    expect(mediaUpdates.at(-1)?.metadata?.title).toBe('C');

    await player.removeTrack(a.id);
    expect(player.currentTrackId.value).toBe(c.id);
    await player.removeTrack(c.id);
    expect(player.tracks.value).toEqual([]);
    expect(player.currentTrackId.value).toBeNull();
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(0);
    expect(mediaSession.update).toHaveBeenLastCalledWith(null, 'none');
    await player.removeTrack('inconnu');
  });

  it('efface la bibliothèque, la file et la position enregistrée', async () => {
    const { player, repository, storage, mediaSession } = createHarness();
    await player.init();
    await player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B')]);
    await player.play();
    player.seek(2);
    player.openFullPlayer();
    await player.clearLibrary();
    expect(player.tracks.value).toEqual([]);
    expect(player.currentTrackId.value).toBeNull();
    expect(player.currentTime.value).toBe(0);
    expect(player.duration.value).toBe(0);
    expect(player.isPlaying.value).toBe(false);
    expect(player.playbackError.value).toBeNull();
    expect(player.isFullPlayerOpen.value).toBe(true);
    expect(await repository.loadAll()).toEqual([]);
    expect(mediaSession.update).toHaveBeenLastCalledWith(null, 'none');
    const saved = JSON.parse(storage.getItem(MUSIC_SESSION_STORAGE_KEY)!);
    expect(saved.state.currentTrackId).toBeNull();
    expect(saved.state.positionSeconds).toBe(0);
  });

  it('signale un morceau introuvable sans planter', async () => {
    const repository = new MemoryMusicRepository();
    const track: MusicTrack = {
      id: 'absent',
      fingerprint: 'fp-absent',
      title: 'Disparu',
      artist: '',
      album: '',
      durationSeconds: 12,
      artworkDataUrl: null,
      fileName: 'disparu.wav',
      mimeType: 'audio/wav',
      fileSize: 100,
      importedAt: 1,
    };
    await repository.save({ track, audio: null });
    const { player, engine } = createHarness({ repository });
    await player.init();
    expect(player.tracks.value[0].missing).toBe(true);
    expect(engine.loadCalls).toBe(0);
    expect(player.currentTime.value).toBe(0);
    await player.play();
    expect(player.isPlaying.value).toBe(false);
    expect(player.playbackError.value).toBe(
      fr.music.errors.playback.replace('{title}', 'Disparu'),
    );
  });

  it('gère une erreur de chargement, de lecture ou un événement error du moteur', async () => {
    const { player, engine } = createHarness();
    engine.loadError = new Error('decode');
    await player.init();
    await player.importFiles([wav('a.wav', 'A')]);

    await player.play();
    expect(player.isPlaying.value).toBe(false);
    expect(player.playbackError.value).toContain('A');
    expect(player.playbackError.value).toContain('Impossible de lire');

    engine.loadError = null;
    await player.play();
    expect(player.isPlaying.value).toBe(true);
    expect(player.playbackError.value).toBeNull();

    engine.triggerError();
    expect(player.isPlaying.value).toBe(false);
    expect(player.playbackError.value).toContain('A');

    engine.playError = new Error('autoplay');
    await player.play();
    expect(player.isPlaying.value).toBe(false);
    expect(player.playbackError.value).toContain('A');
    expect(player.currentTrack.value?.missing).toBeUndefined();

    engine.playError = null;
    await player.play();
    expect(player.isPlaying.value).toBe(true);
  });

  it('relie les commandes Media Session au lecteur et publie les mises à jour', async () => {
    const { player, getMediaHandlers, engine, mediaUpdates, mediaSession } = createHarness();
    await player.init();
    await player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B')]);
    const handlers = getMediaHandlers()!;

    handlers.play();
    await flushPromises();
    expect(player.isPlaying.value).toBe(true);
    handlers.seek(2);
    expect(player.currentTime.value).toBe(2);
    handlers.seekBy(1);
    expect(player.currentTime.value).toBe(3);
    handlers.next();
    await flushPromises();
    expect(player.currentTrackId.value).toBe(player.tracks.value[1].id);
    handlers.previous();
    await flushPromises();
    expect(player.currentTrackId.value).toBe(player.tracks.value[0].id);
    handlers.pause();
    expect(player.isPlaying.value).toBe(false);

    expect(mediaUpdates.some(update => update.playbackState === 'playing')).toBe(true);
    expect(mediaUpdates.at(-1)?.metadata).toMatchObject({
      title: 'A',
      artist: fr.music.unknownArtist,
      album: fr.music.unknownAlbum,
    });

    player.openFullPlayer();
    expect(player.isFullPlayerOpen.value).toBe(true);
    player.closeFullPlayer();
    expect(player.isFullPlayerOpen.value).toBe(false);

    player.dispose();
    expect(engine.destroyed).toBe(true);
    expect(mediaSession.clear).toHaveBeenCalled();
    player.dispose();
  });

  it('sauvegarde la session au pagehide et libère les URL au changement de piste', async () => {
    const { player, engine, storage, revokedUrls } = createHarness();
    await player.init();
    await player.importFiles([wav('a.wav', 'A'), wav('b.wav', 'B')]);
    await player.play();
    engine.advance(2);
    window.dispatchEvent(new Event('pagehide'));
    const saved = JSON.parse(storage.getItem(MUSIC_SESSION_STORAGE_KEY)!);
    expect(saved.state.positionSeconds).toBeCloseTo(2);
    await player.selectTrack(player.tracks.value[1].id);
    expect(revokedUrls.length).toBeGreaterThanOrEqual(1);
    player.dispose();
  });

  it('met à jour la durée depuis le moteur quand les métadonnées sont absentes', async () => {
    const engine = new FakeAudioEngine({ durationSeconds: 7 });
    const { player } = createHarness({ engine });
    await player.init();
    await player.importFiles([wav('sans-duree.wav', 'Sans durée', { durationSeconds: 4 })]);
    // La durée WAV est connue (4 s) ; le moteur fait foi à la lecture.
    expect(player.tracks.value[0].durationSeconds).toBe(4);
    await player.play();
    expect(player.duration.value).toBe(7);
    expect(player.tracks.value[0].durationSeconds).toBe(4);
  });
});
