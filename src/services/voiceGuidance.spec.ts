import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVoiceGuidance } from './voiceGuidance';

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  volume = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

function installSpeech(voices: Array<{ lang: string; name?: string }> = []) {
  const speak = vi.fn();
  const cancel = vi.fn();
  const getVoices = vi.fn(() => voices);
  const synthesis = { speak, cancel, getVoices };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: synthesis,
  });
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return { synthesis, speak, cancel, getVoices };
}

describe('createVoiceGuidance', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: undefined,
    });
  });

  it('se déclare non supportée sans API de synthèse et reste silencieuse', () => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: undefined,
    });
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);

    const voice = createVoiceGuidance();
    expect(voice.supported).toBe(false);
    expect(() => voice.speak('Bonjour')).not.toThrow();
    expect(() => voice.cancel()).not.toThrow();
  });

  it('sélectionne une voix française et prononce le texte avec les réglages attendus', () => {
    const { speak, cancel } = installSpeech([
      { lang: 'en-US', name: 'English' },
      { lang: 'fr-FR', name: 'Amélie' },
    ]);
    const voice = createVoiceGuidance();

    expect(voice.supported).toBe(true);
    voice.speak('  Tournez à droite  ');

    expect(cancel).not.toHaveBeenCalled();
    expect(speak).toHaveBeenCalledTimes(1);
    const utterance = speak.mock.calls[0][0] as FakeUtterance;
    expect(utterance).toBeInstanceOf(FakeUtterance);
    expect(utterance.text).toBe('Tournez à droite');
    expect(utterance.lang).toBe('fr-FR');
    expect(utterance.rate).toBeCloseTo(1.05);
    expect(utterance.volume).toBe(1);
    expect(utterance.voice).toEqual({ lang: 'fr-FR', name: 'Amélie' });
  });

  it('interrompt la lecture précédente quand interrupt est demandé et ignore les textes vides', () => {
    const { speak, cancel } = installSpeech([{ lang: 'fr-CA' }]);
    const voice = createVoiceGuidance();

    voice.speak('Dans 200 mètres, tournez à gauche', { interrupt: true });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);
    expect((speak.mock.calls[0][0] as FakeUtterance).voice).toEqual({ lang: 'fr-CA' });

    voice.speak('   ');
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('appelle onDone une seule fois à la fin ou en cas d’erreur de l’annonce', () => {
    const { speak } = installSpeech([{ lang: 'fr-FR' }]);
    const voice = createVoiceGuidance();
    const done = vi.fn();

    voice.speak('Tournez à droite', { onDone: done });
    const utterance = speak.mock.calls[0][0] as FakeUtterance;
    expect(utterance.onend).toBeTypeOf('function');
    expect(utterance.onerror).toBeTypeOf('function');
    utterance.onend?.();
    utterance.onerror?.();
    utterance.onend?.();
    expect(done).toHaveBeenCalledTimes(1);

    const errorDone = vi.fn();
    voice.speak('Deuxième', { onDone: errorDone });
    const second = speak.mock.calls[1][0] as FakeUtterance;
    second.onerror?.();
    expect(errorDone).toHaveBeenCalledTimes(1);
  });

  it('appelle onDone si la synthèse lève une erreur et ignore les textes vides', () => {
    const { speak } = installSpeech();
    const voice = createVoiceGuidance();
    speak.mockImplementation(() => {
      throw new Error('speech failure');
    });
    const done = vi.fn();
    expect(() => voice.speak('Instruction', { onDone: done })).not.toThrow();
    expect(done).toHaveBeenCalledTimes(1);

    const emptyDone = vi.fn();
    voice.speak('   ', { onDone: emptyDone });
    expect(emptyDone).not.toHaveBeenCalled();
  });

  it('annule la synthèse et absorbe les erreurs de l’API', () => {
    const { speak, cancel } = installSpeech();
    const voice = createVoiceGuidance();

    voice.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);

    speak.mockImplementation(() => {
      throw new Error('speech failure');
    });
    expect(() => voice.speak('Instruction')).not.toThrow();

    cancel.mockImplementation(() => {
      throw new Error('cancel failure');
    });
    expect(() => voice.cancel()).not.toThrow();
  });
});
