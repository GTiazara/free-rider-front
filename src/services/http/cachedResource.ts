import { CircuitBreaker, CircuitOpenError } from './circuitBreaker';
import { isAbortError } from './resilientFetch';
import { TtlCache } from './ttlCache';

export type CacheSource = 'network' | 'cache' | 'stale-cache';

export interface CachedResourceOptions<TParams extends { signal?: AbortSignal }, TResult> {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
  /** Disjoncteur partagé, `null` pour le désactiver, absent pour un défaut. */
  breaker?: CircuitBreaker | null;
  keyOf: (params: TParams) => string;
  fetch: (params: TParams) => Promise<TResult>;
  mark: (result: TResult, source: CacheSource) => void;
  /** Erreurs autorisant un repli sur une entrée périmée. */
  isFallbackEligible: (error: unknown) => boolean;
  /** Erreurs comptabilisées comme échec du disjoncteur. */
  isBreakerFailure: (error: unknown) => boolean;
  createAbortedError: () => Error;
}

export interface CachedResourceClient<TParams extends { signal?: AbortSignal }, TResult> {
  call(params: TParams): Promise<TResult>;
  clear(): void;
  readonly breaker: CircuitBreaker | null;
}

export const DEFAULT_CACHED_ROUTING_TTL_MS = 60_000;
export const DEFAULT_CACHED_ROUTING_MAX_ENTRIES = 40;
export const DEFAULT_CACHED_GEOCODING_TTL_MS = 300_000;
export const DEFAULT_CACHED_GEOCODING_MAX_ENTRIES = 80;

interface Flight<TResult> {
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<TResult>;
}

/**
 * Décorateur générique de client (Decorator/Proxy) ajoutant :
 * - un cache TTL à clé exacte (Repository/Cache) ;
 * - le single-flight des requêtes concurrentes identiques ;
 * - un repli sur un résultat périmé en cas de panne éligible ;
 * - la protection par disjoncteur (State) ;
 * - une gestion d'AbortSignal par appelant (l'abandon d'un appelant n'annule
 *   pas les autres ; la requête sous-jacente n'est annulée que si tous les
 *   appelants ont abandonné).
 */
export function createCachedResource<TParams extends { signal?: AbortSignal }, TResult>(
  baseCall: (params: TParams) => Promise<TResult>,
  options: CachedResourceOptions<TParams, TResult>,
): CachedResourceClient<TParams, TResult> {
  const cache = new TtlCache<string, TResult>({
    ttlMs: options.ttlMs ?? DEFAULT_CACHED_ROUTING_TTL_MS,
    maxEntries: options.maxEntries ?? DEFAULT_CACHED_ROUTING_MAX_ENTRIES,
    now: options.now,
  });
  const breaker =
    options.breaker === null
      ? null
      : options.breaker ??
        new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30_000, halfOpenMaxCalls: 1 });
  const inFlight = new Map<string, Flight<TResult>>();

  function waitForFlight(flight: Flight<TResult>, signal?: AbortSignal): Promise<TResult> {
    flight.waiters += 1;
    return new Promise<TResult>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        flight.waiters -= 1;
        if (flight.waiters <= 0 && !flight.settled) {
          flight.settled = true;
          flight.controller.abort();
          for (const [key, current] of inFlight) {
            if (current === flight) inFlight.delete(key);
          }
        }
        reject(options.createAbortedError());
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      flight.promise.then(
        value => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        },
        error => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  function startFlight(key: string, params: TParams): Flight<TResult> {
    const controller = new AbortController();
    const flight: Flight<TResult> = {
      controller,
      waiters: 0,
      settled: false,
      promise: Promise.resolve(undefined as TResult),
    };

    flight.promise = (async () => {
      try {
        const result = await baseCall({ ...params, signal: controller.signal });
        breaker?.recordSuccess();
        cache.set(key, result);
        options.mark(result, 'network');
        return result;
      } catch (error) {
        if (!isAbortError(error) && options.isBreakerFailure(error)) {
          breaker?.recordFailure();
        }
        const stale = cache.peekStale(key);
        if (stale && !isAbortError(error) && options.isFallbackEligible(error)) {
          options.mark(stale.value, 'stale-cache');
          return stale.value;
        }
        throw error;
      } finally {
        flight.settled = true;
        if (inFlight.get(key) === flight) inFlight.delete(key);
      }
    })();
    // Évite une rejection non gérée si tous les appelants ont abandonné.
    flight.promise.catch(() => undefined);
    inFlight.set(key, flight);
    return flight;
  }

  async function call(params: TParams): Promise<TResult> {
    const signal = params.signal;
    if (signal?.aborted) {
      throw options.createAbortedError();
    }

    const key = options.keyOf(params);
    const cached = cache.get(key);
    if (cached !== undefined) {
      options.mark(cached, 'cache');
      return cached;
    }

    const existing = inFlight.get(key);
    if (existing && !existing.settled && !existing.controller.signal.aborted) {
      return waitForFlight(existing, signal);
    }

    if (breaker && !breaker.canExecute()) {
      const stale = cache.peekStale(key);
      if (stale) {
        options.mark(stale.value, 'stale-cache');
        return stale.value;
      }
      throw new CircuitOpenError();
    }

    const flight = startFlight(key, params);
    return waitForFlight(flight, signal);
  }

  return {
    call,
    clear: () => {
      cache.clear();
    },
    breaker,
  };
}
