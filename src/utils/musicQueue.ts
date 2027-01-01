import type { MusicLibrarySort, MusicRepeatMode, MusicTrack } from '@/types/music';

export interface NextTrackOptions {
  order: readonly string[];
  currentId: string | null;
  repeat: MusicRepeatMode;
  /** `true` quand la fin du morceau est atteinte, `false` pour un clic manuel. */
  auto: boolean;
}

export interface PreviousTrackOptions {
  order: readonly string[];
  currentId: string | null;
  repeat: MusicRepeatMode;
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 0.999999;
  return value;
}

/**
 * Construit un ordre de lecture mélangé déterministe (aléatoire injectable)
 * en conservant le morceau courant en tête lorsqu'il fait partie de la liste.
 */
export function shuffleTrackIds(
  ids: readonly string[],
  currentId: string | null = null,
  random: () => number = Math.random,
): string[] {
  const unique = ids.filter((id, index) => ids.indexOf(id) === index);
  const current = currentId && unique.includes(currentId) ? currentId : null;
  const rest = unique.filter(id => id !== current);
  for (let index = rest.length - 1; index > 0; index -= 1) {
    const pick = Math.floor(clampRandom(random()) * (index + 1));
    const swap = rest[index];
    rest[index] = rest[pick];
    rest[pick] = swap;
  }
  return current ? [current, ...rest] : rest;
}

export function resolveNextTrackId(options: NextTrackOptions): string | null {
  const { order, currentId, repeat, auto } = options;
  if (order.length === 0) return null;
  if (!currentId || !order.includes(currentId)) return order[0];
  if (auto && repeat === 'one') return currentId;
  const index = order.indexOf(currentId);
  if (index < order.length - 1) return order[index + 1];
  if (repeat === 'all' || repeat === 'one') return order[0];
  return null;
}

export function resolvePreviousTrackId(options: PreviousTrackOptions): string | null {
  const { order, currentId, repeat } = options;
  if (order.length === 0) return null;
  if (!currentId || !order.includes(currentId)) return order[0];
  const index = order.indexOf(currentId);
  if (index > 0) return order[index - 1];
  if (repeat === 'all' || repeat === 'one') return order[order.length - 1];
  return order[0];
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'fr', { sensitivity: 'base' });
}

function trackTitle(track: MusicTrack): string {
  return track.title || track.fileName;
}

function trackArtist(track: MusicTrack): string {
  return track.artist;
}

export function filterAndSortTracks(
  tracks: readonly MusicTrack[],
  query: string,
  sort: MusicLibrarySort,
): MusicTrack[] {
  const needle = normalizeSearchText(query);
  const filtered = needle
    ? tracks.filter(track =>
        normalizeSearchText(
          `${track.title} ${track.artist} ${track.album} ${track.fileName}`,
        ).includes(needle),
      )
    : [...tracks];

  filtered.sort((a, b) => {
    if (sort === 'artist') {
      const diff = compareText(trackArtist(a) || '\uffff', trackArtist(b) || '\uffff');
      if (diff !== 0) return diff;
      return compareText(trackTitle(a), trackTitle(b));
    }
    if (sort === 'duration') {
      const diff = a.durationSeconds - b.durationSeconds;
      if (diff !== 0) return diff;
      return compareText(trackTitle(a), trackTitle(b));
    }
    const diff = compareText(trackTitle(a), trackTitle(b));
    if (diff !== 0) return diff;
    return compareText(trackArtist(a), trackArtist(b));
  });

  return filtered;
}
