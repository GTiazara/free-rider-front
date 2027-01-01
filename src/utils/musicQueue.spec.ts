import { describe, expect, it } from 'vitest';
import type { MusicTrack } from '@/types/music';
import {
  filterAndSortTracks,
  resolveNextTrackId,
  resolvePreviousTrackId,
  shuffleTrackIds,
} from './musicQueue';

function track(partial: Partial<MusicTrack> & Pick<MusicTrack, 'id' | 'title'>): MusicTrack {
  return {
    id: partial.id,
    fingerprint: `fp-${partial.id}`,
    title: partial.title,
    artist: partial.artist ?? '',
    album: partial.album ?? '',
    durationSeconds: partial.durationSeconds ?? 0,
    artworkDataUrl: partial.artworkDataUrl ?? null,
    fileName: partial.fileName ?? `${partial.title}.wav`,
    mimeType: 'audio/wav',
    fileSize: 1000,
    importedAt: 1,
  };
}

describe('shuffleTrackIds', () => {
  it('conserve le morceau courant en tête et mélange le reste de façon déterministe', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(shuffleTrackIds(ids, 'b', () => 0)).toEqual(['b', 'c', 'd', 'a']);
    expect(shuffleTrackIds(ids, 'b', () => 0.999)).toEqual(['b', 'a', 'c', 'd']);
    expect(shuffleTrackIds(ids, 'b', () => 0.5)).toEqual(
      shuffleTrackIds(ids, 'b', () => 0.5),
    );
  });

  it('déduplique les identifiants et gère un courant absent ou vide', () => {
    expect(shuffleTrackIds([], 'a')).toEqual([]);
    expect(shuffleTrackIds(['a', 'a', 'b'], null, () => 0.999)).toEqual(['a', 'b']);
    expect(shuffleTrackIds(['a', 'b'], 'z', () => 0.999)).toEqual(['a', 'b']);
  });
});

describe('resolveNextTrackId', () => {
  const order = ['a', 'b', 'c'];

  it('suit l’ordre de la file et gère les fins de liste', () => {
    expect(resolveNextTrackId({ order, currentId: 'a', repeat: 'off', auto: false })).toBe('b');
    expect(resolveNextTrackId({ order, currentId: 'c', repeat: 'off', auto: false })).toBeNull();
    expect(resolveNextTrackId({ order, currentId: 'c', repeat: 'off', auto: true })).toBeNull();
    expect(resolveNextTrackId({ order, currentId: 'c', repeat: 'all', auto: true })).toBe('a');
    expect(resolveNextTrackId({ order, currentId: 'c', repeat: 'one', auto: false })).toBe('a');
  });

  it('rejoue le morceau courant en répétition piste à la fin automatique', () => {
    expect(resolveNextTrackId({ order, currentId: 'b', repeat: 'one', auto: true })).toBe('b');
    expect(resolveNextTrackId({ order, currentId: 'b', repeat: 'one', auto: false })).toBe('c');
  });

  it('gère une liste vide ou un courant absent', () => {
    expect(resolveNextTrackId({ order: [], currentId: null, repeat: 'all', auto: true })).toBeNull();
    expect(resolveNextTrackId({ order, currentId: null, repeat: 'off', auto: false })).toBe('a');
    expect(resolveNextTrackId({ order, currentId: 'z', repeat: 'off', auto: false })).toBe('a');
  });
});

describe('resolvePreviousTrackId', () => {
  const order = ['a', 'b', 'c'];

  it('revient au morceau précédent ou au début', () => {
    expect(resolvePreviousTrackId({ order, currentId: 'c', repeat: 'off' })).toBe('b');
    expect(resolvePreviousTrackId({ order, currentId: 'b', repeat: 'off' })).toBe('a');
    expect(resolvePreviousTrackId({ order, currentId: 'a', repeat: 'off' })).toBe('a');
  });

  it('boucle vers le dernier morceau avec répétition', () => {
    expect(resolvePreviousTrackId({ order, currentId: 'a', repeat: 'all' })).toBe('c');
    expect(resolvePreviousTrackId({ order, currentId: 'a', repeat: 'one' })).toBe('c');
  });

  it('gère une liste vide ou un courant absent', () => {
    expect(resolvePreviousTrackId({ order: [], currentId: 'a', repeat: 'all' })).toBeNull();
    expect(resolvePreviousTrackId({ order, currentId: null, repeat: 'off' })).toBe('a');
  });
});

describe('filterAndSortTracks', () => {
  const tracks = [
    track({ id: '1', title: 'Étoile', artist: 'Zola', album: 'Nuit', durationSeconds: 200 }),
    track({ id: '2', title: 'bateau', artist: 'Alpha', album: 'Mer', durationSeconds: 90 }),
    track({ id: '3', title: 'Ciel', artist: '', album: 'Jour', durationSeconds: 150, fileName: 'ciel.wav' }),
  ];

  it('filtre sans tenir compte de la casse ni des accents sur titre, artiste, album ou fichier', () => {
    expect(filterAndSortTracks(tracks, 'etoile', 'title').map(item => item.id)).toEqual(['1']);
    expect(filterAndSortTracks(tracks, 'ALPHA', 'title').map(item => item.id)).toEqual(['2']);
    expect(filterAndSortTracks(tracks, 'mer', 'title').map(item => item.id)).toEqual(['2']);
    expect(filterAndSortTracks(tracks, 'ciel.wav', 'title').map(item => item.id)).toEqual(['3']);
    expect(filterAndSortTracks(tracks, 'inconnu', 'title')).toEqual([]);
  });

  it('trie par titre, artiste ou durée avec repli français', () => {
    expect(filterAndSortTracks(tracks, '', 'title').map(item => item.id)).toEqual(['2', '3', '1']);
    expect(filterAndSortTracks(tracks, '', 'artist').map(item => item.id)).toEqual(['2', '1', '3']);
    expect(filterAndSortTracks(tracks, '', 'duration').map(item => item.id)).toEqual(['2', '3', '1']);
  });
});
