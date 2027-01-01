import { computed, reactive, ref, watch, type ComputedRef, type Ref } from 'vue';
import { fr } from '@/i18n/fr';
import {
  createAudioEngine,
  type AudioEngine,
  type AudioEngineEvent,
} from '@/services/music/audioEngine';
import {
  createMediaSessionAdapter,
  type MediaSessionAdapter,
} from '@/services/music/mediaSession';
import {
  createMusicRepository,
  type MusicRepository,
} from '@/services/music/musicRepository';
import {
  createMusicSessionStorage,
  DEFAULT_MUSIC_SESSION,
  type MusicSessionStorage,
} from '@/services/music/musicSessionStorage';
import { DUCKING_VOLUME_FACTOR } from '@/services/music/musicDucking';
import {
  createTrackFingerprint,
  isSupportedAudioFile,
  looksLikeSupportedAudio,
  parseMusicMetadata,
} from '@/services/music/metadata';
import type {
  MusicImportError,
  MusicImportErrorCode,
  MusicMetadata,
  MusicRepeatMode,
  MusicTrack,
  PersistedMusicSession,
} from '@/types/music';
import { blobToArrayBuffer } from '@/utils/base64';
import { shuffleTrackIds, resolveNextTrackId, resolvePreviousTrackId } from '@/utils/musicQueue';

export interface MusicPlayerDependencies {
  engine?: AudioEngine;
  repository?: MusicRepository;
  sessionStorage?: MusicSessionStorage;
  mediaSession?: MediaSessionAdapter;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  createId?: () => string;
  random?: () => number;
  now?: () => number;
}

export interface MusicPlayer {
  readonly tracks: Ref<MusicTrack[]>;
  readonly currentTrackId: Ref<string | null>;
  readonly currentTrack: ComputedRef<MusicTrack | null>;
  readonly isPlaying: Ref<boolean>;
  readonly currentTime: Ref<number>;
  readonly duration: Ref<number>;
  readonly volume: Ref<number>;
  readonly muted: Ref<boolean>;
  readonly shuffle: Ref<boolean>;
  readonly repeat: Ref<MusicRepeatMode>;
  readonly ducking: Ref<boolean>;
  readonly isFullPlayerOpen: Ref<boolean>;
  readonly importing: Ref<boolean>;
  readonly importErrors: Ref<MusicImportError[]>;
  readonly importNotice: Ref<string | null>;
  readonly playbackError: Ref<string | null>;
  readonly initialized: Ref<boolean>;
  readonly persistent: ComputedRef<boolean>;
  readonly order: ComputedRef<string[]>;
  init(): Promise<void>;
  importFiles(files: Iterable<File> | ArrayLike<File>): Promise<void>;
  removeTrack(id: string): Promise<void>;
  clearLibrary(): Promise<void>;
  selectTrack(id: string, options?: { autoplay?: boolean }): Promise<void>;
  togglePlay(): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  next(options?: { auto?: boolean }): Promise<void>;
  previous(): Promise<void>;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  setMuted(muted: boolean): void;
  toggleShuffle(): void;
  setShuffle(enabled: boolean): void;
  cycleRepeat(): void;
  setRepeat(mode: MusicRepeatMode): void;
  beginDucking(): void;
  endDucking(): void;
  openFullPlayer(): void;
  closeFullPlayer(): void;
  dispose(): void;
}

const REPEAT_CYCLE: readonly MusicRepeatMode[] = ['off', 'all', 'one'];
let idCounter = 0;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function defaultCreateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  idCounter += 1;
  return `track-${Date.now().toString(36)}-${idCounter}`;
}

function defaultCreateObjectURL(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return `blob:music-${defaultCreateId()}`;
}

function defaultRevokeObjectURL(url: string): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignorer.
    }
  }
}

function defaultNow(): number {
  return Date.now();
}

function inferMimeType(fileName: string, declaredType: string): string {
  if (declaredType) return declaredType;
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'mp3') return 'audio/mpeg';
  if (extension === 'm4a' || extension === 'aac') return 'audio/mp4';
  if (extension === 'ogg' || extension === 'oga' || extension === 'opus') return 'audio/ogg';
  if (extension === 'flac') return 'audio/flac';
  return 'audio/mpeg';
}

export function createMusicPlayer(deps: MusicPlayerDependencies = {}): MusicPlayer {
  const engine = deps.engine ?? createAudioEngine();
  const repository = deps.repository ?? createMusicRepository();
  const sessionStorage = deps.sessionStorage ?? createMusicSessionStorage();
  const mediaSession = deps.mediaSession ?? createMediaSessionAdapter();
  const createObjectURL = deps.createObjectURL ?? defaultCreateObjectURL;
  const revokeObjectURL = deps.revokeObjectURL ?? defaultRevokeObjectURL;
  const createId = deps.createId ?? defaultCreateId;
  const random = deps.random ?? Math.random;
  const now = deps.now ?? defaultNow;

  const tracks = ref<MusicTrack[]>([]);
  const currentTrackId = ref<string | null>(null);
  const isPlaying = ref(false);
  const currentTime = ref(0);
  const duration = ref(0);
  const volume = ref(DEFAULT_MUSIC_SESSION.volume);
  const muted = ref(DEFAULT_MUSIC_SESSION.muted);
  const shuffle = ref(DEFAULT_MUSIC_SESSION.shuffle);
  const repeat = ref<MusicRepeatMode>(DEFAULT_MUSIC_SESSION.repeat);
  const ducking = ref(false);
  const isFullPlayerOpen = ref(false);
  const importing = ref(false);
  const importErrors = ref<MusicImportError[]>([]);
  const importNotice = ref<string | null>(null);
  const playbackError = ref<string | null>(null);
  const initialized = ref(false);

  const blobs = new Map<string, Blob>();
  let currentObjectUrl: string | null = null;
  let loadedTrackId: string | null = null;
  let loadToken = 0;
  let initPromise: Promise<void> | null = null;
  let disposed = false;
  let pendingLoadPosition = 0;
  const internalState = reactive({ shuffleOrder: [] as string[] });

  const currentTrack = computed<MusicTrack | null>(
    () => tracks.value.find(track => track.id === currentTrackId.value) ?? null,
  );

  const trackIds = computed(() => tracks.value.map(track => track.id));

  const order = computed<string[]>(() => {
    const ids = trackIds.value;
    if (!shuffle.value) return ids;
    const known = new Set(ids);
    const ordered = internalState.shuffleOrder.filter(id => known.has(id));
    for (const id of ids) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    return ordered;
  });

  const persistent = computed(() => repository.persistent);

  function titleFor(track: MusicTrack | null): string {
    return track?.title || track?.fileName || fr.music.untitled;
  }

  function effectiveVolume(): number {
    if (muted.value) return 0;
    if (ducking.value) return volume.value * DUCKING_VOLUME_FACTOR;
    return volume.value;
  }

  function applyEffectiveVolume(): void {
    try {
      engine.setVolume(effectiveVolume());
      engine.setMuted(muted.value);
    } catch {
      // Ignorer une erreur de volume.
    }
  }

  function snapshot(): PersistedMusicSession {
    return {
      currentTrackId: currentTrackId.value,
      positionSeconds: Number.isFinite(currentTime.value) ? Math.max(0, currentTime.value) : 0,
      volume: volume.value,
      muted: muted.value,
      shuffle: shuffle.value,
      repeat: repeat.value,
    };
  }

  function persistSession(immediate = false): void {
    try {
      sessionStorage.save(snapshot());
      if (immediate) sessionStorage.flush();
    } catch {
      // La lecture continue même si la session ne peut pas être enregistrée.
    }
  }

  function syncMediaSession(): void {
    try {
      const track = currentTrack.value;
      if (!track) {
        mediaSession.update(null, 'none');
        return;
      }
      mediaSession.update(
        {
          title: titleFor(track),
          artist: track.artist || fr.music.unknownArtist,
          album: track.album || fr.music.unknownAlbum,
          artworkDataUrl: track.artworkDataUrl,
        },
        isPlaying.value ? 'playing' : 'paused',
      );
    } catch {
      // Media Session est optionnel.
    }
  }

  function releaseObjectUrl(): void {
    if (!currentObjectUrl) return;
    const url = currentObjectUrl;
    currentObjectUrl = null;
    try {
      revokeObjectURL(url);
    } catch {
      // Ignorer.
    }
  }

  function stopEngine(): void {
    try {
      engine.pause();
    } catch {
      // Ignorer.
    }
    loadedTrackId = null;
    isPlaying.value = false;
  }

  function handlePlaybackFailure(track: MusicTrack | null): void {
    isPlaying.value = false;
    playbackError.value = track
      ? fr.music.errors.playback.replace('{title}', titleFor(track))
      : fr.music.errors.playbackGeneric;
  }

  function updateDurationFromEngine(track: MusicTrack | null, engineDuration: number): void {
    if (!Number.isFinite(engineDuration) || engineDuration <= 0) return;
    duration.value = engineDuration;
    if (track && engineDuration > 0 && (!track.durationSeconds || track.durationSeconds <= 0)) {
      track.durationSeconds = engineDuration;
    }
  }

  function markMissing(track: MusicTrack): void {
    const index = tracks.value.findIndex(item => item.id === track.id);
    if (index >= 0) {
      tracks.value[index] = { ...tracks.value[index], missing: true };
    }
  }

  async function loadTrack(
    track: MusicTrack,
    options: { autoplay: boolean; seekTo?: number },
  ): Promise<void> {
    const token = ++loadToken;
    const blob = blobs.get(track.id);
    if (!blob) {
      markMissing(track);
      stopEngine();
      releaseObjectUrl();
      duration.value = track.durationSeconds || 0;
      currentTime.value = options.seekTo ?? 0;
      pendingLoadPosition = currentTime.value;
      if (options.autoplay) {
        handlePlaybackFailure(track);
      }
      return;
    }
    if (!engine.supported) {
      stopEngine();
      if (options.autoplay) handlePlaybackFailure(track);
      return;
    }
    releaseObjectUrl();
    let url: string;
    try {
      url = createObjectURL(blob);
    } catch {
      loadedTrackId = null;
      if (options.autoplay) handlePlaybackFailure(track);
      return;
    }
    currentObjectUrl = url;
    const previousUrl = url;
    applyEffectiveVolume();
    try {
      const loadPromise = engine.load(url);
      await loadPromise;
    } catch {
      if (token !== loadToken) return;
      if (currentObjectUrl === previousUrl) releaseObjectUrl();
      loadedTrackId = null;
      duration.value = track.durationSeconds || 0;
      if (options.autoplay) handlePlaybackFailure(track);
      return;
    }
    if (token !== loadToken) return;
    loadedTrackId = track.id;
    const engineDuration = engine.duration();
    if (engineDuration > 0) {
      duration.value = engineDuration;
      if (!track.durationSeconds || track.durationSeconds <= 0) {
        track.durationSeconds = engineDuration;
      }
    } else {
      duration.value = track.durationSeconds || 0;
    }
    const target = options.seekTo ?? 0;
    const bounded = duration.value > 0 ? clamp(target, 0, duration.value) : Math.max(0, target);
    try {
      engine.seek(bounded);
    } catch {
      // Ignorer.
    }
    currentTime.value = bounded;
    pendingLoadPosition = bounded;
    applyEffectiveVolume();
    if (options.autoplay) {
      await startPlayback(track, token);
    }
  }

  async function startPlayback(track: MusicTrack, token?: number): Promise<void> {
    if (!engine.supported) {
      handlePlaybackFailure(track);
      return;
    }
    playbackError.value = null;
    try {
      await engine.play();
      if (token !== undefined && token !== loadToken) return;
      if (disposed) return;
      isPlaying.value = true;
    } catch {
      if (token !== undefined && token !== loadToken) return;
      handlePlaybackFailure(track);
    }
  }

  async function playTrack(track: MusicTrack, options: { autoplay: boolean; seekTo?: number }) {
    playbackError.value = null;
    currentTrackId.value = track.id;
    if (loadedTrackId !== track.id) {
      await loadTrack(track, options);
    } else if (options.autoplay) {
      const bounded =
        duration.value > 0
          ? clamp(options.seekTo ?? currentTime.value, 0, duration.value)
          : Math.max(0, options.seekTo ?? currentTime.value);
      if (options.seekTo !== undefined) {
        engine.seek(bounded);
        currentTime.value = bounded;
      }
      await startPlayback(track);
    }
    persistSession(true);
  }

  function handleEngineEvent(event: AudioEngineEvent): void {
    if (disposed) return;
    if (event === 'timeupdate') {
      try {
        const position = engine.currentTime();
        if (Number.isFinite(position) && position >= 0) {
          currentTime.value = duration.value > 0 ? Math.min(position, duration.value) : position;
        }
      } catch {
        // Ignorer.
      }
      persistSession(false);
    } else if (event === 'loadedmetadata' || event === 'durationchange') {
      updateDurationFromEngine(currentTrack.value, engine.duration());
    } else if (event === 'play') {
      isPlaying.value = true;
    } else if (event === 'pause') {
      isPlaying.value = false;
    } else if (event === 'ended') {
      void next({ auto: true });
    } else if (event === 'error') {
      const track = currentTrack.value;
      isPlaying.value = false;
      loadedTrackId = null;
      releaseObjectUrl();
      handlePlaybackFailure(track);
    }
  }

  const unsubscribeEngine = engine.subscribe(handleEngineEvent);

  function handlePageHide(): void {
    persistSession(true);
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', handlePageHide);
  }

  function initSessionHandlers(): void {
    try {
      mediaSession.setHandlers({
        play: () => {
          void player.play();
        },
        pause: () => {
          player.pause();
        },
        previous: () => {
          void player.previous();
        },
        next: () => {
          void player.next();
        },
        seek: seconds => {
          player.seek(seconds);
        },
        seekBy: deltaSeconds => {
          player.seek(player.currentTime.value + deltaSeconds);
        },
      });
    } catch {
      // Media Session est optionnel.
    }
  }

  async function init(): Promise<void> {
    if (initialized.value) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      initSessionHandlers();
      let session: PersistedMusicSession | null = null;
      try {
        session = sessionStorage.load();
      } catch {
        session = null;
      }
      if (session) {
        volume.value = session.volume;
        muted.value = session.muted;
        shuffle.value = session.shuffle;
        repeat.value = session.repeat;
      } else {
        volume.value = DEFAULT_MUSIC_SESSION.volume;
        muted.value = DEFAULT_MUSIC_SESSION.muted;
        shuffle.value = DEFAULT_MUSIC_SESSION.shuffle;
        repeat.value = DEFAULT_MUSIC_SESSION.repeat;
      }
      try {
        const entries = await repository.loadAll();
        const loadedTracks: MusicTrack[] = [];
        for (const entry of entries) {
          if (!entry.track || !entry.track.id) continue;
          const track: MusicTrack = { ...entry.track };
          if (entry.audio) {
            blobs.set(track.id, entry.audio);
            delete track.missing;
          } else {
            track.missing = true;
          }
          loadedTracks.push(track);
        }
        tracks.value = loadedTracks;
      } catch {
        tracks.value = [];
      }
      if (shuffle.value) {
        internalState.shuffleOrder = shuffleTrackIds(
          tracks.value.map(track => track.id),
          null,
          random,
        );
      }
      const sessionTrackExists = Boolean(
        session?.currentTrackId &&
          tracks.value.some(track => track.id === session.currentTrackId),
      );
      const restoredId = sessionTrackExists
        ? session!.currentTrackId
        : (tracks.value[0]?.id ?? null);
      currentTrackId.value = restoredId;
      applyEffectiveVolume();
      if (restoredId) {
        const track = tracks.value.find(item => item.id === restoredId) ?? null;
        const restoredPosition = sessionTrackExists ? (session?.positionSeconds ?? 0) : 0;
        if (track) {
          if (shuffle.value) {
            internalState.shuffleOrder = shuffleTrackIds(
              tracks.value.map(item => item.id),
              track.id,
              random,
            );
          }
          await loadTrack(track, { autoplay: false, seekTo: restoredPosition });
        }
      } else {
        currentTime.value = 0;
        duration.value = 0;
      }
      initialized.value = true;
      syncMediaSession();
    })();
    try {
      await initPromise;
    } finally {
      initPromise = null;
    }
  }

  async function importFiles(files: Iterable<File> | ArrayLike<File>): Promise<void> {
    if (!initialized.value) await init();
    const list: File[] = Array.isArray(files)
      ? [...files]
      : typeof (files as Iterable<File>)[Symbol.iterator] === 'function'
        ? [...(files as Iterable<File>)]
        : Array.from(files as ArrayLike<File>);
    if (list.length === 0) {
      importNotice.value = fr.music.importEmpty;
      importErrors.value = [];
      return;
    }
    importing.value = true;
    importErrors.value = [];
    importNotice.value = null;
    const errors: MusicImportError[] = [];
    const pushError = (fileName: string, code: MusicImportErrorCode) => {
      errors.push({ fileName, code });
    };
    const knownFingerprints = new Set(tracks.value.map(track => track.fingerprint));
    let importedCount = 0;
    try {
      for (const file of list) {
        const fileName = file?.name ?? fr.music.untitled;
        if (!isSupportedAudioFile({ name: fileName, type: file?.type, size: file?.size })) {
          pushError(fileName, 'unsupported');
          continue;
        }
        if (!file || !file.size || file.size <= 0) {
          pushError(fileName, 'corrupt');
          continue;
        }
        const fingerprint = createTrackFingerprint(file);
        if (knownFingerprints.has(fingerprint)) {
          pushError(fileName, 'duplicate');
          continue;
        }
        let buffer: ArrayBuffer;
        try {
          buffer = await blobToArrayBuffer(file);
        } catch {
          pushError(fileName, 'corrupt');
          continue;
        }
        if (!buffer || buffer.byteLength === 0 || !looksLikeSupportedAudio(new Uint8Array(buffer), fileName)) {
          pushError(fileName, 'corrupt');
          continue;
        }
        let metadata: MusicMetadata;
        try {
          metadata = parseMusicMetadata(buffer, fileName);
        } catch {
          metadata = {
            title: fileName.replace(/\.[^.]+$/, ''),
            artist: '',
            album: '',
            durationSeconds: 0,
            artworkDataUrl: null,
          };
        }
        let id = createId();
        let guard = 0;
        while (
          (blobs.has(id) || tracks.value.some(item => item.id === id)) &&
          guard < 100
        ) {
          guard += 1;
          id = createId();
        }
        const track: MusicTrack = {
          id,
          fingerprint,
          title: metadata.title,
          artist: metadata.artist,
          album: metadata.album,
          durationSeconds: metadata.durationSeconds,
          artworkDataUrl: metadata.artworkDataUrl,
          fileName,
          mimeType: inferMimeType(fileName, file.type ?? ''),
          fileSize: file.size,
          importedAt: now(),
        };
        const blob = file.slice(0, file.size, track.mimeType);
        try {
          await repository.save({ track, audio: blob });
        } catch {
          pushError(fileName, 'storage');
          continue;
        }
        knownFingerprints.add(fingerprint);
        blobs.set(id, blob);
        tracks.value = [...tracks.value, track];
        importedCount += 1;
        if (!currentTrackId.value) {
          currentTrackId.value = id;
          currentTime.value = 0;
          duration.value = track.durationSeconds || 0;
          await loadTrack(track, { autoplay: false, seekTo: 0 });
        }
      }
    } finally {
      importing.value = false;
    }
    if (shuffle.value && importedCount > 0) {
      internalState.shuffleOrder = shuffleTrackIds(
        tracks.value.map(track => track.id),
        currentTrackId.value,
        random,
      );
    }
    importErrors.value = errors;
    importNotice.value = importedCount > 0 ? fr.music.importedSummary.replace('{count}', String(importedCount)) : null;
    persistSession(true);
    syncMediaSession();
  }

  async function removeTrack(id: string): Promise<void> {
    if (!tracks.value.some(track => track.id === id)) return;
    const wasCurrent = currentTrackId.value === id;
    const orderBefore = [...order.value];
    const positionInOrder = orderBefore.indexOf(id);
    const remaining = tracks.value.filter(track => track.id !== id);
    tracks.value = remaining;
    blobs.delete(id);
    internalState.shuffleOrder = internalState.shuffleOrder.filter(item => item !== id);
    try {
      await repository.remove(id);
    } catch {
      // La suppression visuelle reste acquise ; le stockage sera nettoyé au prochain effacement.
    }
    if (!wasCurrent) {
      persistSession(true);
      return;
    }
    ++loadToken;
    stopEngine();
    releaseObjectUrl();
    loadedTrackId = null;
    playbackError.value = null;
    const nextId = order.value[Math.min(Math.max(positionInOrder, 0), order.value.length - 1)] ?? order.value[0] ?? null;
    currentTrackId.value = nextId;
    currentTime.value = 0;
    duration.value = nextId ? (remaining.find(t => t.id === nextId)?.durationSeconds ?? 0) : 0;
    if (nextId) {
      const nextTrack = remaining.find(track => track.id === nextId);
      if (nextTrack) await loadTrack(nextTrack, { autoplay: false, seekTo: 0 });
    }
    persistSession(true);
    syncMediaSession();
  }

  async function clearLibrary(): Promise<void> {
    ++loadToken;
    stopEngine();
    releaseObjectUrl();
    loadedTrackId = null;
    tracks.value = [];
    blobs.clear();
    internalState.shuffleOrder = [];
    currentTrackId.value = null;
    currentTime.value = 0;
    duration.value = 0;
    playbackError.value = null;
    importErrors.value = [];
    importNotice.value = null;
    try {
      await repository.clear();
    } catch {
      // Ignorer : l'utilisateur voit la bibliothèque vidée.
    }
    sessionStorage.clear();
    persistSession(true);
    syncMediaSession();
  }

  async function selectTrack(id: string, options: { autoplay?: boolean } = {}): Promise<void> {
    if (!initialized.value) await init();
    const track = tracks.value.find(item => item.id === id);
    if (!track) return;
    const autoplay = options.autoplay ?? true;
    if (currentTrackId.value === id) {
      if (autoplay && !isPlaying.value) await play();
      return;
    }
    const wasCurrent = currentTrackId.value;
    playbackError.value = null;
    currentTime.value = 0;
    pendingLoadPosition = 0;
    await playTrack(track, { autoplay, seekTo: 0 });
    if (wasCurrent !== id) syncMediaSession();
  }

  async function play(): Promise<void> {
    if (!initialized.value) await init();
    const track = currentTrack.value;
    if (!track) {
      const firstId = order.value[0] ?? null;
      if (!firstId) return;
      const firstTrack = tracks.value.find(item => item.id === firstId);
      if (firstTrack) await selectTrack(firstTrack.id, { autoplay: true });
      return;
    }
    if (loadedTrackId !== track.id) {
      playbackError.value = null;
      await loadTrack(track, { autoplay: true, seekTo: pendingLoadPosition || currentTime.value });
      persistSession(true);
      syncMediaSession();
      return;
    }
    await startPlayback(track);
    persistSession(true);
    syncMediaSession();
  }

  function pause(): void {
    if (!isPlaying.value && engine.paused()) {
      persistSession(true);
      return;
    }
    try {
      engine.pause();
    } catch {
      // Ignorer.
    }
    isPlaying.value = false;
    persistSession(true);
    syncMediaSession();
  }

  async function togglePlay(): Promise<void> {
    if (isPlaying.value) pause();
    else await play();
  }

  async function next(options: { auto?: boolean } = {}): Promise<void> {
    if (!initialized.value) await init();
    const auto = options.auto ?? false;
    const currentId = currentTrackId.value;
    const nextId = resolveNextTrackId({
      order: order.value,
      currentId,
      repeat: repeat.value,
      auto,
    });
    if (nextId === null) {
      if (!auto) return;
      // Fin de la file sans répétition : on s'arrête proprement.
      pause();
      currentTime.value = 0;
      pendingLoadPosition = 0;
      if (loadedTrackId === currentId) {
        try {
          engine.seek(0);
        } catch {
          // Ignorer.
        }
      }
      persistSession(true);
      syncMediaSession();
      return;
    }
    const track = tracks.value.find(item => item.id === nextId);
    if (!track) return;
    const shouldPlay = auto || isPlaying.value;
    if (nextId === currentId) {
      if (loadedTrackId !== track.id) {
        await loadTrack(track, { autoplay: shouldPlay, seekTo: 0 });
      } else {
        try {
          engine.seek(0);
        } catch {
          // Ignorer.
        }
        currentTime.value = 0;
        pendingLoadPosition = 0;
        if (shouldPlay) await startPlayback(track);
      }
      persistSession(true);
      syncMediaSession();
      return;
    }
    currentTime.value = 0;
    pendingLoadPosition = 0;
    await playTrack(track, { autoplay: shouldPlay, seekTo: 0 });
    syncMediaSession();
  }

  async function previous(): Promise<void> {
    if (!initialized.value) await init();
    const currentTrackValue = currentTrack.value;
    if (!currentTrackValue) return;
    // Au-delà de 3 secondes, précédent revient au début du morceau courant.
    const position = loadedTrackId === currentTrackValue.id ? engine.currentTime() : currentTime.value;
    if (position > 3) {
      seek(0);
      return;
    }
    const prevId = resolvePreviousTrackId({
      order: order.value,
      currentId: currentTrackId.value,
      repeat: repeat.value,
    });
    if (!prevId) return;
    if (prevId === currentTrackId.value) {
      seek(0);
      return;
    }
    const track = tracks.value.find(item => item.id === prevId);
    if (!track) return;
    const shouldPlay = isPlaying.value;
    currentTime.value = 0;
    pendingLoadPosition = 0;
    await playTrack(track, { autoplay: shouldPlay, seekTo: 0 });
    syncMediaSession();
  }

  function seek(seconds: number): void {
    const max = duration.value;
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const bounded = max > 0 ? clamp(safe, 0, max) : safe;
    currentTime.value = bounded;
    pendingLoadPosition = bounded;
    if (currentTrackId.value && loadedTrackId === currentTrackId.value) {
      try {
        engine.seek(bounded);
      } catch {
        // Ignorer.
      }
    }
    persistSession(true);
  }

  function setVolume(nextVolume: number): void {
    volume.value = clamp(Number.isFinite(nextVolume) ? nextVolume : 0, 0, 1);
    applyEffectiveVolume();
    persistSession(true);
  }

  function setMuted(nextMuted: boolean): void {
    muted.value = Boolean(nextMuted);
    applyEffectiveVolume();
    persistSession(true);
  }

  function toggleMute(): void {
    setMuted(!muted.value);
  }

  function setShuffle(enabled: boolean): void {
    shuffle.value = Boolean(enabled);
    internalState.shuffleOrder = shuffle.value
      ? shuffleTrackIds(
          tracks.value.map(track => track.id),
          currentTrackId.value,
          random,
        )
      : [];
    persistSession(true);
  }

  function toggleShuffle(): void {
    setShuffle(!shuffle.value);
  }

  function setRepeat(mode: MusicRepeatMode): void {
    repeat.value = REPEAT_CYCLE.includes(mode) ? mode : 'off';
    persistSession(true);
  }

  function cycleRepeat(): void {
    const index = REPEAT_CYCLE.indexOf(repeat.value);
    setRepeat(REPEAT_CYCLE[(index + 1) % REPEAT_CYCLE.length]);
  }

  function beginDucking(): void {
    if (ducking.value) return;
    ducking.value = true;
    applyEffectiveVolume();
  }

  function endDucking(): void {
    if (!ducking.value) return;
    ducking.value = false;
    applyEffectiveVolume();
  }

  function openFullPlayer(): void {
    isFullPlayerOpen.value = true;
  }

  function closeFullPlayer(): void {
    isFullPlayerOpen.value = false;
  }

  const stopMediaWatch = watch([currentTrack, isPlaying], () => {
    syncMediaSession();
  });

  const player: MusicPlayer = {
    tracks,
    currentTrackId,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    muted,
    shuffle,
    repeat,
    ducking,
    isFullPlayerOpen,
    importing,
    importErrors,
    importNotice,
    playbackError,
    initialized,
    persistent,
    order,
    init,
    importFiles,
    removeTrack,
    clearLibrary,
    selectTrack,
    togglePlay,
    play,
    pause,
    next,
    previous,
    seek,
    setVolume,
    toggleMute,
    setMuted,
    toggleShuffle,
    setShuffle,
    cycleRepeat,
    setRepeat,
    beginDucking,
    endDucking,
    openFullPlayer,
    closeFullPlayer,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopMediaWatch();
      unsubscribeEngine();
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', handlePageHide);
      }
      try {
        engine.pause();
      } catch {
        // Ignorer.
      }
      releaseObjectUrl();
      try {
        sessionStorage.flush();
        sessionStorage.dispose();
      } catch {
        // Ignorer.
      }
      try {
        mediaSession.clear();
      } catch {
        // Ignorer.
      }
      try {
        engine.destroy();
      } catch {
        // Ignorer.
      }
      loadedTrackId = null;
    },
  };

  return player;
}

let sharedPlayer: MusicPlayer | null = null;

export function getMusicPlayer(): MusicPlayer {
  if (!sharedPlayer) {
    sharedPlayer = createMusicPlayer();
  }
  return sharedPlayer;
}

export function useMusicPlayer(): MusicPlayer {
  return getMusicPlayer();
}

export function setMusicPlayerForTests(player: MusicPlayer | null): void {
  sharedPlayer = player;
}
