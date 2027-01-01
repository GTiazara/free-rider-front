import type { VoiceGuidance, VoiceSpeakOptions } from '@/services/voiceGuidance';

export const DUCKING_VOLUME_FACTOR = 0.25;
export const MIN_DUCKING_FALLBACK_MS = 1_800;
export const MAX_DUCKING_FALLBACK_MS = 15_000;

export interface MusicDuckingTarget {
  beginDucking(): void;
  endDucking(): void;
}

export interface DuckingVoiceGuidanceOptions {
  setTimeoutFn?: (handler: () => void, timeout: number) => number;
  clearTimeoutFn?: (handle: number) => void;
}

/**
 * Estime la durée d'une annonce vocale française pour armer un minuteur de
 * secours borné lorsque la synthèse n'émet jamais `onend`.
 */
export function estimateSpeechDurationMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const estimate = 1_200 + words * 420;
  return Math.max(
    MIN_DUCKING_FALLBACK_MS,
    Math.min(MAX_DUCKING_FALLBACK_MS, Math.round(estimate)),
  );
}

/**
 * Decorator autour de `VoiceGuidance` : atténue la musique pendant chaque
 * annonce vocale et rétablit le volume à la fin, à l'erreur ou à l'annulation.
 * Un minuteur de secours évite un ducking permanent si `onend` n'est pas émis.
 */
export function createDuckingVoiceGuidance(
  voice: VoiceGuidance,
  target: MusicDuckingTarget,
  options: DuckingVoiceGuidanceOptions = {},
): VoiceGuidance {
  const schedule =
    options.setTimeoutFn ??
    ((handler: () => void, timeout: number) =>
      setTimeout(handler, timeout) as unknown as number);
  const cancelTimer =
    options.clearTimeoutFn ??
    ((handle: number) => {
      clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    });

  let token = 0;
  let active = false;
  let timer: number | null = null;

  function clearFallbackTimer(): void {
    if (timer !== null) {
      cancelTimer(timer);
      timer = null;
    }
  }

  function endDucking(): void {
    if (!active) return;
    active = false;
    clearFallbackTimer();
    try {
      target.endDucking();
    } catch {
      // Le lecteur ne doit jamais faire échouer le guidage.
    }
  }

  function finish(announcementToken: number): void {
    if (announcementToken !== token) return;
    endDucking();
  }

  function cancel(): void {
    token += 1;
    endDucking();
    voice.cancel();
  }

  return {
    get supported(): boolean {
      return voice.supported;
    },
    speak(text: string, speakOptions?: VoiceSpeakOptions): void {
      const trimmed = text.trim();
      if (!voice.supported || trimmed.length === 0) {
        if (voice.supported && trimmed.length === 0) return;
        voice.speak(text, speakOptions);
        return;
      }

      // Une nouvelle annonce remplace la précédente sans relâcher le ducking.
      token += 1;
      const currentToken = token;
      clearFallbackTimer();
      if (!active) {
        active = true;
        try {
          target.beginDucking();
        } catch {
          // Ignorer : la voix doit continuer même si l'atténuation échoue.
        }
      }

      const userOnDone = speakOptions?.onDone;
      timer = schedule(() => {
        timer = null;
        finish(currentToken);
      }, estimateSpeechDurationMs(trimmed));

      try {
        voice.speak(trimmed, {
          ...speakOptions,
          onDone: () => {
            finish(currentToken);
            if (userOnDone) {
              try {
                userOnDone();
              } catch {
                // Ignorer.
              }
            }
          },
        });
      } catch {
        finish(currentToken);
      }
    },
    cancel,
  };
}
