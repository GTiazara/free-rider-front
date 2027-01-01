import { describe, expect, it, vi } from 'vitest';
import {
  createMediaSessionAdapter,
  type MediaSessionHandlers,
} from './mediaSession';

class FakeMediaMetadata {
  title?: string;
  artist?: string;
  album?: string;
  artwork?: Array<{ src: string; sizes?: string; type?: string }>;
  constructor(init: FakeMediaMetadata) {
    Object.assign(this, init);
  }
}

function createFakeMediaSession() {
  const handlers = new Map<string, ((details?: unknown) => void) | null>();
  return {
    metadata: null as unknown,
    playbackState: 'none',
    handlers,
    setActionHandler: vi.fn((action: string, handler: ((details?: unknown) => void) | null) => {
      if (action === 'unsupported') throw new Error('nope');
      handlers.set(action, handler);
    }),
  };
}

function createHandlers(): MediaSessionHandlers {
  return {
    play: vi.fn(),
    pause: vi.fn(),
    previous: vi.fn(),
    next: vi.fn(),
    seek: vi.fn(),
    seekBy: vi.fn(),
  };
}

describe('createMediaSessionAdapter', () => {
  it('se déclare non supporté sans API et reste silencieux', () => {
    const adapter = createMediaSessionAdapter({ mediaSession: null, metadataCtor: null });
    expect(adapter.supported).toBe(false);
    expect(() =>
      adapter.update(
        { title: 'T', artist: 'A', album: 'B', artworkDataUrl: null },
        'playing',
      ),
    ).not.toThrow();
    expect(() => adapter.setHandlers(createHandlers())).not.toThrow();
    expect(() => adapter.clear()).not.toThrow();
  });

  it('publie métadonnées, pochette et état de lecture', () => {
    const session = createFakeMediaSession();
    const adapter = createMediaSessionAdapter({
      mediaSession: session as never,
      metadataCtor: FakeMediaMetadata as never,
    });
    expect(adapter.supported).toBe(true);

    adapter.update(
      {
        title: 'Titre',
        artist: 'Artiste',
        album: 'Album',
        artworkDataUrl: 'data:image/png;base64,AAAA',
      },
      'playing',
    );
    expect(session.metadata).toBeInstanceOf(FakeMediaMetadata);
    expect(session.metadata).toMatchObject({
      title: 'Titre',
      artist: 'Artiste',
      album: 'Album',
      artwork: [{ src: 'data:image/png;base64,AAAA', sizes: '512x512', type: 'image/png' }],
    });
    expect(session.playbackState).toBe('playing');

    adapter.update(
      { title: 'Sans image', artist: '', album: '', artworkDataUrl: null },
      'paused',
    );
    expect((session.metadata as FakeMediaMetadata).artwork).toEqual([]);
    expect(session.playbackState).toBe('paused');

    adapter.update(null, 'none');
    expect(session.metadata).toBeNull();
    expect(session.playbackState).toBe('none');
  });

  it('relie les actions système aux handlers du lecteur', () => {
    const session = createFakeMediaSession();
    const adapter = createMediaSessionAdapter({
      mediaSession: session as never,
      metadataCtor: FakeMediaMetadata as never,
    });
    const handlers = createHandlers();
    adapter.setHandlers(handlers);

    expect([...session.handlers.keys()].sort()).toEqual(
      ['nexttrack', 'pause', 'play', 'previoustrack', 'seekbackward', 'seekforward', 'seekto'].sort(),
    );
    session.handlers.get('play')?.();
    session.handlers.get('pause')?.();
    session.handlers.get('previoustrack')?.();
    session.handlers.get('nexttrack')?.();
    session.handlers.get('seekto')?.({ seekTime: 42 });
    session.handlers.get('seekto')?.({ seekTime: 'bad' });
    session.handlers.get('seekbackward')?.({ seekOffset: 15 });
    session.handlers.get('seekbackward')?.();
    session.handlers.get('seekforward')?.({ seekOffset: 5 });

    expect(handlers.play).toHaveBeenCalledTimes(1);
    expect(handlers.pause).toHaveBeenCalledTimes(1);
    expect(handlers.previous).toHaveBeenCalledTimes(1);
    expect(handlers.next).toHaveBeenCalledTimes(1);
    expect(handlers.seek).toHaveBeenCalledTimes(1);
    expect(handlers.seek).toHaveBeenCalledWith(42);
    expect(handlers.seekBy).toHaveBeenCalledWith(-15);
    expect(handlers.seekBy).toHaveBeenCalledWith(-10);
    expect(handlers.seekBy).toHaveBeenCalledWith(5);

    adapter.clear();
    expect(session.metadata).toBeNull();
    expect(session.playbackState).toBe('none');
    expect(session.handlers.get('play')).toBeNull();
  });

  it('absorbe les erreurs de Media Session et des handlers', () => {
    const session = createFakeMediaSession();
    const adapter = createMediaSessionAdapter({
      mediaSession: session as never,
      metadataCtor: FakeMediaMetadata as never,
    });
    const handlers = createHandlers();
    (handlers.play as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('handler failure');
    });
    adapter.setHandlers(handlers);
    expect(() => session.handlers.get('play')?.()).not.toThrow();

    session.setActionHandler.mockImplementation(() => {
      throw new Error('unsupported');
    });
    expect(() => adapter.setHandlers(handlers)).not.toThrow();

    Object.defineProperty(session, 'metadata', {
      set() {
        throw new Error('metadata failure');
      },
      get() {
        return null;
      },
      configurable: true,
    });
    expect(() =>
      adapter.update({ title: 'X', artist: '', album: '', artworkDataUrl: null }, 'playing'),
    ).not.toThrow();
  });
});
