import { describe, expect, it, vi } from 'vitest';
import { HtmlAudioEngine } from './audioEngine';
import { FakeAudioEngine } from './testing';

class FakeAudioElement {
  preload = '';
  src = '';
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  readyState = 0;
  private listeners = new Map<string, Set<() => void>>();

  play = vi.fn(() => {
    this.paused = false;
    this.dispatch('play');
    return Promise.resolve();
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatch('pause');
  });
  load = vi.fn();
  removeAttribute = vi.fn();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
}

function createEngine(options: { readyState?: number } = {}) {
  const element = new FakeAudioElement();
  if (options.readyState !== undefined) element.readyState = options.readyState;
  const engine = new HtmlAudioEngine({
    createAudio: () => element as unknown as HTMLAudioElement,
    loadTimeoutMs: 100,
  });
  return { engine, element };
}

describe('HtmlAudioEngine', () => {
  it('se déclare non supporté sans élément audio et rejette proprement', async () => {
    const engine = new HtmlAudioEngine({
      createAudio: () => null as unknown as HTMLAudioElement,
    });
    expect(engine.supported).toBe(false);
    await expect(engine.load('blob:test')).rejects.toThrow();
    await expect(engine.play()).rejects.toThrow();
    expect(() => engine.pause()).not.toThrow();
    expect(() => engine.seek(2)).not.toThrow();
    expect(() => engine.setVolume(0.5)).not.toThrow();
    expect(() => engine.setMuted(true)).not.toThrow();
    expect(engine.currentTime()).toBe(0);
    expect(engine.duration()).toBe(0);
    expect(engine.paused()).toBe(true);
    expect(() => engine.destroy()).not.toThrow();
  });

  it('charge une source et résout sur loadedmetadata puis canplay', async () => {
    const { engine, element } = createEngine();
    const events: string[] = [];
    engine.subscribe(event => events.push(event));

    const firstLoad = engine.load('blob:un');
    expect(element.src).toBe('blob:un');
    expect(element.load).toHaveBeenCalledTimes(1);
    element.dispatch('loadedmetadata');
    await expect(firstLoad).resolves.toBeUndefined();

    const secondLoad = engine.load('blob:deux');
    element.dispatch('canplay');
    await expect(secondLoad).resolves.toBeUndefined();
    element.readyState = 1;
    const thirdLoad = engine.load('blob:trois');
    await expect(thirdLoad).resolves.toBeUndefined();
    expect(events).toContain('loadedmetadata');
    expect(events).toContain('canplay');
  });

  it('rejette le chargement en cas d’erreur et remplace un chargement précédent', async () => {
    const { engine, element } = createEngine();
    const pending = engine.load('blob:un');
    const superseded = engine.load('blob:deux');
    await expect(pending).rejects.toThrow();
    element.dispatch('error');
    await expect(superseded).rejects.toThrow();
  });

  it('propage les événements média et les commandes de lecture', async () => {
    const { engine, element } = createEngine();
    const events: string[] = [];
    const unsubscribe = engine.subscribe(event => events.push(event));

    await engine.play();
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(engine.paused()).toBe(false);

    element.dispatch('timeupdate');
    element.dispatch('durationchange');
    element.dispatch('loadedmetadata');
    element.dispatch('ended');
    engine.pause();
    engine.setMuted(true);
    engine.destroy();
    unsubscribe();
    expect(events).toContain('play');
    expect(events).toContain('timeupdate');
    expect(events).toContain('durationchange');
    expect(events).toContain('ended');
    expect(events).toContain('pause');
    expect(element.removeAttribute).toHaveBeenCalledWith('src');
  });

  it('borne le seek et le volume, et normalise les valeurs invalides', () => {
    const { engine, element } = createEngine();
    element.duration = 120;
    element.currentTime = 45.5;
    expect(engine.duration()).toBe(120);
    expect(engine.currentTime()).toBe(45.5);

    engine.seek(200);
    expect(element.currentTime).toBe(120);
    engine.seek(-5);
    expect(element.currentTime).toBe(0);
    engine.seek(Number.NaN);
    expect(element.currentTime).toBe(0);

    engine.setVolume(2);
    expect(element.volume).toBe(1);
    engine.setVolume(-1);
    expect(element.volume).toBe(0);
    engine.setVolume(0.4);
    expect(element.volume).toBe(0.4);
    engine.setVolume(Number.NaN);
    expect(element.volume).toBe(0);

    element.duration = Number.NaN;
    element.currentTime = Number.NaN;
    expect(engine.duration()).toBe(0);
    expect(engine.currentTime()).toBe(0);
  });

  it('absorbe les rejets de lecture et les erreurs des abonnés', async () => {
    const { engine, element } = createEngine();
    element.play.mockRejectedValueOnce(new Error('NotAllowedError'));
    await expect(engine.play()).rejects.toThrow('NotAllowedError');

    engine.subscribe(() => {
      throw new Error('observer failure');
    });
    expect(() => element.dispatch('timeupdate')).not.toThrow();
  });

  it('rejette un chargement en attente lors de la destruction', async () => {
    const { engine, element } = createEngine();
    const pending = engine.load('blob:un');
    engine.destroy();
    await expect(pending).rejects.toThrow();
    expect(element.pause).toHaveBeenCalled();
    expect(() => engine.destroy()).not.toThrow();
  });
});

describe('FakeAudioEngine', () => {
  it('simule lecture, pause, seek, avancement et erreurs', async () => {
    const engine = new FakeAudioEngine({ durationSeconds: 10 });
    await engine.load('blob:a');
    expect(engine.loaded).toBe(true);
    await engine.play();
    expect(engine.paused()).toBe(false);
    engine.advance(4);
    expect(engine.currentTime()).toBe(4);
    engine.seek(20);
    expect(engine.currentTime()).toBe(10);
    engine.setVolume(0.5);
    engine.setMuted(true);
    expect(engine.volume).toBe(0.5);
    expect(engine.muted).toBe(true);

    const events: string[] = [];
    engine.subscribe(event => events.push(event));
    engine.pause();
    expect(events).toContain('pause');
    engine.triggerError();
    expect(events).toContain('error');
    engine.destroy();
    expect(engine.destroyed).toBe(true);

    const failing = new FakeAudioEngine({ loadError: new Error('bad'), playError: new Error('no') });
    await expect(failing.load('x')).rejects.toThrow('bad');
  });

  it('refuse de lire sans source chargée', async () => {
    const engine = new FakeAudioEngine();
    await expect(engine.play()).rejects.toThrow();
  });
});
