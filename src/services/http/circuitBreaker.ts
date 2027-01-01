export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  /** Nombre d'échecs consécutifs avant ouverture du circuit. */
  failureThreshold?: number;
  /** Durée (ms) pendant laquelle le circuit reste ouvert avant un essai. */
  resetTimeoutMs?: number;
  /** Nombre d'appels d'essai autorisés en état `half-open`. */
  halfOpenMaxCalls?: number;
  now?: () => number;
}

export class CircuitOpenError extends Error {
  constructor(message = 'Service temporairement indisponible.') {
    super(message);
    this.name = 'CircuitOpenError';
  }
}

/**
 * Disjoncteur à états `closed` → `open` → `half-open` → `closed` (State).
 * Protège un service en panne en rejetant rapidement les appels pendant un
 * délai, puis autorise un essai de rétablissement borné.
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt = 0;
  private halfOpenCalls = 0;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenMaxCalls: number;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions = {}) {
    const threshold = Math.trunc(options.failureThreshold ?? 3);
    const timeout = Math.trunc(options.resetTimeoutMs ?? 30_000);
    const halfOpen = Math.trunc(options.halfOpenMaxCalls ?? 1);
    this.failureThreshold = threshold > 0 ? threshold : 1;
    this.resetTimeoutMs = timeout >= 0 ? timeout : 0;
    this.halfOpenMaxCalls = halfOpen > 0 ? halfOpen : 1;
    this.now = options.now ?? (() => Date.now());
  }

  get currentState(): CircuitState {
    this.refresh();
    return this.state;
  }

  private refresh(): void {
    if (this.state === 'open' && this.now() - this.openedAt >= this.resetTimeoutMs) {
      this.state = 'half-open';
      this.halfOpenCalls = 0;
    }
  }

  /** Indique si un appel peut être tenté ; consomme un essai en `half-open`. */
  canExecute(): boolean {
    this.refresh();
    if (this.state === 'open') return false;
    if (this.state === 'half-open') {
      if (this.halfOpenCalls >= this.halfOpenMaxCalls) return false;
      this.halfOpenCalls += 1;
      return true;
    }
    return true;
  }

  recordSuccess(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.halfOpenCalls = 0;
  }

  recordFailure(): void {
    this.refresh();
    if (this.state === 'half-open') {
      this.trip();
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.trip();
    }
  }

  reset(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.halfOpenCalls = 0;
  }

  private trip(): void {
    this.state = 'open';
    this.openedAt = this.now();
    this.halfOpenCalls = 0;
  }
}
