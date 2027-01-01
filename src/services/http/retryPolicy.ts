export interface RetryOptions {
  /** Nombre total de tentatives (1 = aucun réessai). */
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Proportion de jitter appliquée au délai (0 = déterministe). */
  jitterRatio?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

export type RetryPolicy = RetryOptions;

export const DEFAULT_RETRY_BASE_DELAY_MS = 300;
export const DEFAULT_RETRY_MAX_DELAY_MS = 3000;
export const DEFAULT_RETRY_JITTER_RATIO = 0.2;

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Délai exponentiel plafonné, majoré d'un jitter borné par `maxDelayMs`. */
export function computeRetryDelayMs(
  attempt: number,
  options: Pick<RetryOptions, 'baseDelayMs' | 'maxDelayMs' | 'jitterRatio' | 'random'> = {},
): number {
  const base = Math.max(0, options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
  const max = Math.max(base, options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? DEFAULT_RETRY_JITTER_RATIO));
  const random = options.random ?? Math.random;
  const exponential = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  const jitter = exponential * jitterRatio * Math.min(1, Math.max(0, random()));
  return Math.min(max, Math.round(exponential + jitter));
}

/**
 * Exécute une opération avec un nombre borné de tentatives et un backoff
 * exponentiel + jitter. `sleep`, `random` et `shouldRetry` sont injectables
 * pour des tests déterministes et des politiques ciblées (ex. réseau/timeout).
 */
export async function runWithRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.trunc(options.attempts ?? 1));
  const sleep = options.sleep ?? defaultSleep;
  const shouldRetry = options.shouldRetry ?? (() => true);

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !shouldRetry(error, attempt)) {
        throw error;
      }
      await sleep(computeRetryDelayMs(attempt, options));
    }
  }
  throw lastError;
}
