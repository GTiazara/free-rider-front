export interface VoiceSpeakOptions {
  interrupt?: boolean;
  /** Appelé une seule fois lorsque l'annonce se termine, échoue ou est annulée. */
  onDone?: () => void;
}

export interface VoiceGuidance {
  readonly supported: boolean;
  speak(text: string, options?: VoiceSpeakOptions): void;
  cancel(): void;
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as Window & { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  return candidate ?? null;
}

function getUtteranceCtor(): typeof SpeechSynthesisUtterance | null {
  if (typeof SpeechSynthesisUtterance === 'undefined') return null;
  return SpeechSynthesisUtterance;
}

function pickFrenchVoice(synthesis: SpeechSynthesis): SpeechSynthesisVoice | null {
  try {
    const voices = typeof synthesis.getVoices === 'function' ? synthesis.getVoices() : [];
    if (!Array.isArray(voices)) return null;
    return (
      voices.find(voice => /^fr[-_]/i.test(voice.lang) && /fr/i.test(voice.lang)) ??
      voices.find(voice => /^fr/i.test(voice.lang)) ??
      null
    );
  } catch {
    return null;
  }
}

function safeCall(callback: (() => void) | undefined): void {
  if (!callback) return;
  try {
    callback();
  } catch {
    // Un callback de fin ne doit jamais perturber le guidage.
  }
}

export function createVoiceGuidance(): VoiceGuidance {
  const synthesis = getSpeechSynthesis();
  const Utterance = getUtteranceCtor();
  const supported = Boolean(synthesis && Utterance && typeof synthesis.speak === 'function');

  return {
    supported,
    speak(text: string, options?: VoiceSpeakOptions): void {
      if (!supported || !synthesis || !Utterance) return;
      const trimmed = text.trim();
      if (trimmed.length === 0) return;
      let doneCalled = false;
      const done = () => {
        if (doneCalled) return;
        doneCalled = true;
        safeCall(options?.onDone);
      };
      try {
        if (options?.interrupt) {
          synthesis.cancel();
        }
        const utterance = new Utterance(trimmed);
        utterance.lang = 'fr-FR';
        utterance.rate = 1.05;
        utterance.volume = 1;
        const voice = pickFrenchVoice(synthesis);
        if (voice) utterance.voice = voice;
        utterance.onend = done;
        utterance.onerror = done;
        synthesis.speak(utterance);
      } catch {
        // La synthèse vocale est un bonus : aucune erreur ne doit perturber le guidage.
        done();
      }
    },
    cancel(): void {
      if (!supported || !synthesis) return;
      try {
        synthesis.cancel();
      } catch {
        // Ignorer les erreurs de synthèse vocale.
      }
    },
  };
}
