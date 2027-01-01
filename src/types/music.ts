export type MusicRepeatMode = 'off' | 'all' | 'one';

export type MusicLibrarySort = 'title' | 'artist' | 'duration';

export interface MusicTrack {
  id: string;
  fingerprint: string;
  title: string;
  artist: string;
  album: string;
  durationSeconds: number;
  artworkDataUrl: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  importedAt: number;
  missing?: boolean;
}

export interface MusicMetadata {
  title: string;
  artist: string;
  album: string;
  durationSeconds: number;
  artworkDataUrl: string | null;
}

export interface PersistedMusicSession {
  currentTrackId: string | null;
  positionSeconds: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: MusicRepeatMode;
}

export interface StoredMusicTrack {
  track: MusicTrack;
  /** `null` lorsque le contenu audio est introuvable dans le stockage local. */
  audio: Blob | null;
}

export type MusicImportErrorCode = 'unsupported' | 'corrupt' | 'duplicate' | 'storage';

export interface MusicImportError {
  fileName: string;
  code: MusicImportErrorCode;
}
