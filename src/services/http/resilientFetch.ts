export interface ResilientFetchOptions {
  /** Délai maximal (ms) avant annulation de la requête. `<= 0` désactive le timeout. */
  timeoutMs?: number;
  /** Signal d'annulation de l'appelant, combiné au timeout interne. */
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export class TimeoutError extends Error {
  constructor(message = 'La requête a dépassé le délai maximal.') {
    super(message);
    this.name = 'TimeoutError';
  }
}

/** Crée une erreur nommée `AbortError` (compatible DOMException/AbortController). */
export function createAbortError(message = 'Requête annulée.'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
}

/**
 * `fetch` résilient : borne la durée d'un appel et combine le timeout interne
 * avec le signal d'annulation de l'appelant. Une annulation par timeout produit
 * une `TimeoutError`, distincte d'une annulation par l'appelant (`AbortError`).
 */
export async function resilientFetch(
  input: Parameters<typeof fetch>[0],
  init: RequestInit = {},
  options: ResilientFetchOptions = {},
): Promise<Response> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs;
  const externalSignal = options.signal ?? init.signal ?? undefined;

  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return doFetch(input, { ...init, signal: externalSignal });
  }

  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onExternalAbort: (() => void) | null = null;
  let timedOut = false;

  const fetchPromise = doFetch(input, { ...init, signal: controller.signal });
  // Évite une rejection non gérée si le timeout ou l'abandon gagne la course.
  fetchPromise.catch(() => undefined);

  const guardPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      // Rejette la TimeoutError avant d'abandonner la requête : même si le
      // fetch sous-jacent rejette une AbortError de façon synchrone, le
      // timeout reste prioritaire.
      reject(new TimeoutError());
      controller.abort();
    }, timeoutMs);
    if (externalSignal) {
      onExternalAbort = () => {
        controller.abort();
        reject(createAbortError());
      };
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  });

  try {
    return await Promise.race([fetchPromise, guardPromise]);
  } catch (error) {
    if (timedOut) {
      throw error instanceof TimeoutError ? error : new TimeoutError();
    }
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    throw error;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
