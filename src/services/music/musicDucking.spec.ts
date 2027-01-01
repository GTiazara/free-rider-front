import { describe, expect, it, vi } from 'vitest';
import type { VoiceGuidance, VoiceSpeakOptions } from '@/services/voiceGuidance';
import {
  MAX_DUCKING_FALLBACK_MS,
  MIN_DUCKING_FALLBACK_MS,
  createDuckingVoiceGuidance,
  estimateSpeechDurationMs,
} from './musicDucking';

function createFakeVoice(supported = true) {
  const calls: Array<{ text: string; options?: VoiceSpeakOptions }> = [];
  const cancel = vi.fn();
  const speak = vi.fn((text: string, options?: VoiceSpeakOptions) => {
    calls.push({ text, options });
  });
  const voice: VoiceGuidance = {
    supported,
    speak,
    cancel,
  };
  return { voice, speak, cancel, calls };
}

function createFakeTarget() {
  return {
    beginDucking: vi.fn(),
    endDucking: vi.fn(),
  };
}

function createTimerHarness() {
  let handle = 0;
  const timers = new Map<number, { fn: () => void; delay: number }>();
  return {
    timers,
    setTimeoutFn: (fn: () => void, delay: number) => {
      handle += 1;
      timers.set(handle, { fn, delay });
      return handle;
    },
    clearTimeoutFn: (id: number) => {
      timers.delete(id);
    },
    runNext() {
      const [id, timer] = [...timers][0] ?? [];
      if (id === undefined || !timer) return;
      timers.delete(id);
      timer.fn();
    },
  };
}

describe('estimateSpeechDurationMs', () => {
  it('borne la durée estimée entre 1,8 s et 15 s', () => {
    expect(estimateSpeechDurationMs('')).toBe(MIN_DUCKING_FALLBACK_MS);
    expect(estimateSpeechDurationMs('Tournez à droite')).toBeGreaterThan(MIN_DUCKING_FALLBACK_MS);
    const longText = Array.from({ length: 200 }, () => 'mot').join(' ');
    expect(estimateSpeechDurationMs(longText)).toBe(MAX_DUCKING_FALLBACK_MS);
  });
});

describe('createDuckingVoiceGuidance', () => {
  it('atténue pendant l’annonce et rétablit à la fin', () => {
    const voice = createFakeVoice();
    const target = createFakeTarget();
    const timers = createTimerHarness();
    const ducking = createDuckingVoiceGuidance(voice.voice, target, timers);
    expect(ducking.supported).toBe(true);

    const userDone = vi.fn();
    ducking.speak('Tournez à gauche', { interrupt: true, onDone: userDone });
    expect(target.beginDucking).toHaveBeenCalledTimes(1);
    expect(target.endDucking).not.toHaveBeenCalled();
    expect(voice.calls).toHaveLength(1);
    expect(voice.calls[0].text).toBe('Tournez à gauche');
    expect(voice.calls[0].options?.interrupt).toBe(true);
    expect(voice.calls[0].options?.onDone).toBeTypeOf('function');
    expect(timers.timers.size).toBe(1);

    voice.calls[0].options?.onDone?.();
    expect(target.endDucking).toHaveBeenCalledTimes(1);
    expect(userDone).toHaveBeenCalledTimes(1);
    expect(timers.timers.size).toBe(0);
  });

  it('reste atténué pendant des annonces successives et ignore l’ancien callback', () => {
    const voice = createFakeVoice();
    const target = createFakeTarget();
    const timers = createTimerHarness();
    const ducking = createDuckingVoiceGuidance(voice.voice, target, timers);

    ducking.speak('Première annonce');
    const firstOnDone = voice.calls[0].options?.onDone;
    const firstTimerId = [...timers.timers.keys()][0];
    ducking.speak('Deuxième annonce');
    expect(target.beginDucking).toHaveBeenCalledTimes(1);
    expect(timers.timers.has(firstTimerId)).toBe(false);
    expect(timers.timers.size).toBe(1);

    firstOnDone?.();
    expect(target.endDucking).not.toHaveBeenCalled();

    voice.calls[1].options?.onDone?.();
    expect(target.endDucking).toHaveBeenCalledTimes(1);
  });

  it('utilise le minuteur de secours quand la fin n’est jamais signalée', () => {
    const voice = createFakeVoice();
    const target = createFakeTarget();
    const timers = createTimerHarness();
    const ducking = createDuckingVoiceGuidance(voice.voice, target, timers);

    ducking.speak('Annonce sans fin');
    expect(timers.timers.size).toBe(1);
    timers.runNext();
    expect(target.endDucking).toHaveBeenCalledTimes(1);

    // Un onDone tardif ne relance pas endDucking.
    voice.calls[0].options?.onDone?.();
    expect(target.endDucking).toHaveBeenCalledTimes(1);
  });

  it('annule le ducking et la voix sans erreur', () => {
    const voice = createFakeVoice();
    const target = createFakeTarget();
    const timers = createTimerHarness();
    const ducking = createDuckingVoiceGuidance(voice.voice, target, timers);

    ducking.speak('Annonce');
    ducking.cancel();
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    expect(target.endDucking).toHaveBeenCalledTimes(1);
    expect(timers.timers.size).toBe(0);

    // L'ancien onDone est invalidé par l'annulation.
    voice.calls[0].options?.onDone?.();
    expect(target.endDucking).toHaveBeenCalledTimes(1);

    ducking.cancel();
    expect(target.endDucking).toHaveBeenCalledTimes(1);
  });

  it('n’atténue pas si la voix est muette, vide ou non supportée', () => {
    const target = createFakeTarget();
    const unsupported = createFakeVoice(false);
    const noDuck = createDuckingVoiceGuidance(unsupported.voice, target);
    expect(noDuck.supported).toBe(false);
    noDuck.speak('Bonjour');
    expect(target.beginDucking).not.toHaveBeenCalled();
    expect(unsupported.speak).toHaveBeenCalledTimes(1);

    const supported = createFakeVoice(true);
    const ducking = createDuckingVoiceGuidance(supported.voice, target);
    ducking.speak('   ');
    expect(target.beginDucking).not.toHaveBeenCalled();
    expect(supported.speak).not.toHaveBeenCalled();
  });

  it('rétablit le volume si la synthèse échoue', () => {
    const voice = createFakeVoice();
    voice.speak.mockImplementation(() => {
      throw new Error('speech failure');
    });
    const target = createFakeTarget();
    const ducking = createDuckingVoiceGuidance(voice.voice, target);
    expect(() => ducking.speak('Bonjour')).not.toThrow();
    expect(target.beginDucking).toHaveBeenCalledTimes(1);
    expect(target.endDucking).toHaveBeenCalledTimes(1);
  });

  it('absorbe les erreurs du callback utilisateur et de la cible', () => {
    const voice = createFakeVoice();
    const target = createFakeTarget();
    target.beginDucking.mockImplementation(() => {
      throw new Error('duck fail');
    });
    const ducking = createDuckingVoiceGuidance(voice.voice, target);
    expect(() => ducking.speak('Bonjour', {
      onDone: () => {
        throw new Error('user fail');
      },
    })).not.toThrow();
    expect(() => voice.calls[0].options?.onDone?.()).not.toThrow();

    target.endDucking.mockImplementation(() => {
      throw new Error('unduck fail');
    });
    ducking.speak('Encore');
    expect(() => voice.calls[1].options?.onDone?.()).not.toThrow();
  });
});
