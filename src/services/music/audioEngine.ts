export type AudioEngineEvent =
  | 'timeupdate'
  | 'loadedmetadata'
  | 'durationchange'
  | 'canplay'
  | 'ended'
  | 'play'
  | 'pause'
  | 'error';

export type AudioEngineListener = (event: AudioEngineEvent) => void;

/**
 * Contrat du moteur audio : isole le DOM (`HTMLAudioElement`) et permet un
 * moteur factice déterministe dans les tests unitaires et d'intégration.
 */
export interface AudioEngine {
  readonly supported: boolean;
  load(src: string): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  currentTime(): number;
  duration(): number;
  paused(): boolean;
  subscribe(listener: AudioEngineListener): () => void;
  destroy(): void;
}

export interface HtmlAudioEngineOptions {
  createAudio?: () => HTMLAudioElement;
  loadTimeoutMs?: number;
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0;
  return Math.max(0, Math.min(1, volume));
}

function createDefaultAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  try {
    return new Audio();
  } catch {
    return null;
  }
}

export class HtmlAudioEngine implements AudioEngine {
  private readonly audio: HTMLAudioElement | null;
  private readonly listeners = new Set<AudioEngineListener>();
  private readonly loadTimeoutMs: number;
  private pendingLoad:
    | {
        resolve: () => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | null = null;
  private destroyed = false;

  constructor(options: HtmlAudioEngineOptions = {}) {
    this.audio = options.createAudio ? options.createAudio() : createDefaultAudio();
    this.loadTimeoutMs = Math.max(100, options.loadTimeoutMs ?? 10_000);
    if (this.audio) {
      this.audio.preload = 'metadata';
      this.attach();
    }
  }

  get supported(): boolean {
    return this.audio !== null;
  }

  private get element(): HTMLAudioElement | null {
    return this.destroyed ? null : this.audio;
  }

  private emit(event: AudioEngineEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // Un abonné défaillant ne doit pas casser le moteur audio.
      }
    }
  }

  private settleLoad(error?: Error): void {
    const pending = this.pendingLoad;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingLoad = null;
    if (error) pending.reject(error);
    else pending.resolve();
  }

  private readonly onLoadedMetadata = () => {
    this.emit('loadedmetadata');
    this.settleLoad();
  };

  private readonly onCanPlay = () => {
    this.emit('canplay');
    this.settleLoad();
  };

  private readonly onDurationChange = () => {
    this.emit('durationchange');
  };

  private readonly onTimeUpdate = () => {
    this.emit('timeupdate');
  };

  private readonly onEnded = () => {
    this.emit('ended');
  };

  private readonly onPlay = () => {
    this.emit('play');
  };

  private readonly onPause = () => {
    this.emit('pause');
  };

  private readonly onError = () => {
    this.settleLoad(new Error('Audio load error'));
    this.emit('error');
  };

  private attach(): void {
    const audio = this.audio;
    if (!audio || typeof audio.addEventListener !== 'function') return;
    audio.addEventListener('loadedmetadata', this.onLoadedMetadata);
    audio.addEventListener('canplay', this.onCanPlay);
    audio.addEventListener('durationchange', this.onDurationChange);
    audio.addEventListener('timeupdate', this.onTimeUpdate);
    audio.addEventListener('ended', this.onEnded);
    audio.addEventListener('play', this.onPlay);
    audio.addEventListener('pause', this.onPause);
    audio.addEventListener('error', this.onError);
  }

  private detach(): void {
    const audio = this.audio;
    if (!audio || typeof audio.removeEventListener !== 'function') return;
    audio.removeEventListener('loadedmetadata', this.onLoadedMetadata);
    audio.removeEventListener('canplay', this.onCanPlay);
    audio.removeEventListener('durationchange', this.onDurationChange);
    audio.removeEventListener('timeupdate', this.onTimeUpdate);
    audio.removeEventListener('ended', this.onEnded);
    audio.removeEventListener('play', this.onPlay);
    audio.removeEventListener('pause', this.onPause);
    audio.removeEventListener('error', this.onError);
  }

  load(src: string): Promise<void> {
    const audio = this.element;
    if (!audio) return Promise.reject(new Error('Audio engine unavailable'));
    const previous = this.pendingLoad;
    if (previous) {
      clearTimeout(previous.timer);
      this.pendingLoad = null;
      previous.reject(new Error('Audio load superseded'));
    }
    return new Promise<void>((resolve, reject) => {
      try {
        audio.pause();
      } catch {
        // Ignorer une erreur de pause avant chargement.
      }
      const timer = setTimeout(() => {
        this.settleLoad(new Error('Audio load timeout'));
      }, this.loadTimeoutMs);
      this.pendingLoad = { resolve, reject, timer };
      try {
        audio.src = src;
        audio.load();
      } catch (error) {
        this.settleLoad(error instanceof Error ? error : new Error('Audio load failed'));
        return;
      }
      if (typeof audio.readyState === 'number' && audio.readyState >= 1) {
        Promise.resolve().then(() => {
          if (!this.destroyed && this.pendingLoad) {
            this.emit('loadedmetadata');
            this.settleLoad();
          }
        });
      }
    });
  }

  play(): Promise<void> {
    const audio = this.element;
    if (!audio) return Promise.reject(new Error('Audio engine unavailable'));
    try {
      const result = audio.play();
      if (result && typeof result.then === 'function') {
        return result.catch(error => {
          throw error instanceof Error ? error : new Error('Audio play failed');
        });
      }
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('Audio play failed'));
    }
  }

  pause(): void {
    const audio = this.element;
    if (!audio) return;
    try {
      audio.pause();
    } catch {
      // Ignorer.
    }
  }

  seek(seconds: number): void {
    const audio = this.element;
    if (!audio) return;
    const duration = this.duration();
    const target = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const bounded = duration > 0 ? Math.min(duration, target) : target;
    try {
      audio.currentTime = bounded;
    } catch {
      // Ignorer si le média n'est pas encore prêt.
    }
  }

  setVolume(volume: number): void {
    const audio = this.element;
    if (!audio) return;
    try {
      audio.volume = clampVolume(volume);
    } catch {
      // Ignorer.
    }
  }

  setMuted(muted: boolean): void {
    const audio = this.element;
    if (!audio) return;
    audio.muted = Boolean(muted);
  }

  currentTime(): number {
    const audio = this.element;
    const value = audio?.currentTime;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
  }

  duration(): number {
    const audio = this.element;
    const value = audio?.duration;
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  }

  paused(): boolean {
    const audio = this.element;
    return audio ? audio.paused : true;
  }

  subscribe(listener: AudioEngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    const pending = this.pendingLoad;
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingLoad = null;
      pending.reject(new Error('Audio engine destroyed'));
    }
    this.detach();
    const audio = this.audio;
    if (audio) {
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignorer.
      }
    }
    this.listeners.clear();
    this.destroyed = true;
  }
}

export function createAudioEngine(): AudioEngine {
  return new HtmlAudioEngine();
}
