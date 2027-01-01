export type MediaPlaybackState = 'none' | 'paused' | 'playing';

export interface MediaSessionMetadata {
  title: string;
  artist: string;
  album: string;
  artworkDataUrl: string | null;
}

export interface MediaSessionHandlers {
  play(): void;
  pause(): void;
  previous(): void;
  next(): void;
  seek(seconds: number): void;
  seekBy(deltaSeconds: number): void;
}

export interface MediaSessionAdapter {
  readonly supported: boolean;
  update(metadata: MediaSessionMetadata | null, playbackState: MediaPlaybackState): void;
  setHandlers(handlers: MediaSessionHandlers): void;
  clear(): void;
}

interface MediaSessionLike {
  metadata: unknown;
  playbackState: MediaPlaybackState;
  setActionHandler(action: string, handler: ((details?: unknown) => void) | null): void;
}

interface MediaMetadataLike {
  title?: string;
  artist?: string;
  album?: string;
  artwork?: Array<{ src: string; sizes?: string; type?: string }>;
}

type MediaMetadataCtor = new (init: MediaMetadataLike) => unknown;
type MediaSessionNavigator = Navigator & { mediaSession?: MediaSessionLike };

const ACTION_NAMES = [
  'play',
  'pause',
  'previoustrack',
  'nexttrack',
  'seekto',
  'seekbackward',
  'seekforward',
] as const;

export interface MediaSessionAdapterOptions {
  mediaSession?: MediaSessionLike | null;
  metadataCtor?: MediaMetadataCtor | null;
}

function getMediaSession(): MediaSessionLike | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as MediaSessionNavigator).mediaSession;
  if (!candidate || typeof candidate.setActionHandler !== 'function') return null;
  return candidate;
}

function getMetadataCtor(): MediaMetadataCtor | null {
  if (typeof MediaMetadata === 'undefined') return null;
  return MediaMetadata as unknown as MediaMetadataCtor;
}

function inferArtworkType(dataUrl: string): string {
  const match = /^data:([^;,]+)/i.exec(dataUrl);
  return match?.[1] ?? 'image/jpeg';
}

export function createMediaSessionAdapter(
  options: MediaSessionAdapterOptions = {},
): MediaSessionAdapter {
  const session = options.mediaSession === undefined ? getMediaSession() : options.mediaSession;
  const Metadata =
    options.metadataCtor === undefined ? getMetadataCtor() : options.metadataCtor;
  let handlers: MediaSessionHandlers | null = null;

  function applyHandlers(): void {
    if (!session) return;
    for (const action of ACTION_NAMES) {
      let handler: ((details?: unknown) => void) | null = null;
      if (handlers) {
        if (action === 'play') handler = () => handlers?.play();
        else if (action === 'pause') handler = () => handlers?.pause();
        else if (action === 'previoustrack') handler = () => handlers?.previous();
        else if (action === 'nexttrack') handler = () => handlers?.next();
        else if (action === 'seekto') {
          handler = details => {
            const seekTime = (details as { seekTime?: unknown } | undefined)?.seekTime;
            if (typeof seekTime === 'number' && Number.isFinite(seekTime)) {
              handlers?.seek(seekTime);
            }
          };
        } else if (action === 'seekbackward') {
          handler = details => {
            const offset = (details as { seekOffset?: unknown } | undefined)?.seekOffset;
            handlers?.seekBy(-(typeof offset === 'number' && Number.isFinite(offset) ? offset : 10));
          };
        } else if (action === 'seekforward') {
          handler = details => {
            const offset = (details as { seekOffset?: unknown } | undefined)?.seekOffset;
            handlers?.seekBy(typeof offset === 'number' && Number.isFinite(offset) ? offset : 10);
          };
        }
      }
      try {
        const wrapped = handler
          ? (details?: unknown) => {
              try {
                handler!(details);
              } catch {
                // Une commande système ne doit jamais faire planter l'application.
              }
            }
          : null;
        session.setActionHandler(action, wrapped);
      } catch {
        // Action non supportée par le navigateur.
      }
    }
  }

  return {
    get supported(): boolean {
      return session !== null;
    },
    setHandlers(nextHandlers: MediaSessionHandlers): void {
      handlers = nextHandlers;
      applyHandlers();
    },
    update(metadata: MediaSessionMetadata | null, playbackState: MediaPlaybackState): void {
      if (!session) return;
      try {
        if (!metadata) {
          session.metadata = null;
        } else if (Metadata) {
          const artwork = metadata.artworkDataUrl
            ? [
                {
                  src: metadata.artworkDataUrl,
                  sizes: '512x512',
                  type: inferArtworkType(metadata.artworkDataUrl),
                },
              ]
            : [];
          session.metadata = new Metadata({
            title: metadata.title,
            artist: metadata.artist,
            album: metadata.album,
            artwork,
          });
        }
        session.playbackState = playbackState;
      } catch {
        // Media Session est un bonus : aucune erreur visible.
      }
    },
    clear(): void {
      if (!session) return;
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // Ignorer.
      }
      handlers = null;
      applyHandlers();
    },
  };
}
