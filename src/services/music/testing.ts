import type { AudioEngine, AudioEngineEvent, AudioEngineListener } from './audioEngine';

export interface FakeAudioEngineOptions {
  durationSeconds?: number;
  loadError?: Error | null;
  playError?: Error | null;
  supported?: boolean;
}

/**
 * Moteur audio déterministe pour les tests : aucun Web Audio, aucun DOM,
 * avancement manuel du temps et événements observables.
 */
export class FakeAudioEngine implements AudioEngine {
  readonly supported: boolean;
  durationSeconds: number;
  loadError: Error | null;
  playError: Error | null;
  src: string | null = null;
  loaded = false;
  playCalls = 0;
  pauseCalls = 0;
  loadCalls = 0;
  destroyed = false;
  volume = 1;
  muted = false;
  private time = 0;
  private pausedState = true;
  private readonly listeners = new Set<AudioEngineListener>();

  constructor(options: FakeAudioEngineOptions = {}) {
    this.durationSeconds = options.durationSeconds ?? 4;
    this.loadError = options.loadError ?? null;
    this.playError = options.playError ?? null;
    this.supported = options.supported ?? true;
  }

  private emit(event: AudioEngineEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  async load(src: string): Promise<void> {
    this.loadCalls += 1;
    if (this.loadError) throw this.loadError;
    this.src = src;
    this.loaded = true;
    this.time = 0;
    this.pausedState = true;
    this.emit('loadedmetadata');
  }

  async play(): Promise<void> {
    this.playCalls += 1;
    if (this.playError) throw this.playError;
    if (!this.loaded) throw new Error('No audio loaded');
    this.pausedState = false;
    this.emit('play');
  }

  pause(): void {
    this.pauseCalls += 1;
    if (this.pausedState) return;
    this.pausedState = true;
    this.emit('pause');
  }

  seek(seconds: number): void {
    const bounded = Math.max(0, this.durationSeconds > 0 ? Math.min(this.durationSeconds, seconds) : seconds);
    this.time = Number.isFinite(bounded) ? bounded : 0;
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
  }

  currentTime(): number {
    return this.time;
  }

  duration(): number {
    return this.durationSeconds;
  }

  paused(): boolean {
    return this.pausedState;
  }

  subscribe(listener: AudioEngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Simule l'avancée de la lecture et déclenche `ended` à la fin. */
  advance(seconds: number): void {
    if (this.pausedState || !this.loaded) return;
    this.time = Math.min(this.durationSeconds, this.time + Math.max(0, seconds));
    this.emit('timeupdate');
    if (this.time >= this.durationSeconds) {
      this.pausedState = true;
      this.emit('pause');
      this.emit('ended');
    }
  }

  /** Simule un événement d'erreur du moteur (fichier corrompu en cours de lecture). */
  triggerError(): void {
    this.pausedState = true;
    this.emit('error');
  }

  destroy(): void {
    this.destroyed = true;
    this.pausedState = true;
    this.listeners.clear();
  }
}
