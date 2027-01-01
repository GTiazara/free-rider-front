import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from './circuitBreaker';

describe('CircuitBreaker', () => {
  it('passe closed → open après le seuil d’échecs et rejette rapidement', () => {
    let now = 0;
    const breaker = new CircuitBreaker({
      failureThreshold: 3,
      resetTimeoutMs: 1000,
      now: () => now,
    });

    expect(breaker.currentState).toBe('closed');
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.canExecute()).toBe(true);
    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');
    expect(breaker.canExecute()).toBe(false);
    expect(breaker.canExecute()).toBe(false);
  });

  it('passe en half-open après le délai, autorise un essai puis se referme en cas de succès', () => {
    let now = 0;
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
      halfOpenMaxCalls: 1,
      now: () => now,
    });
    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');

    now = 999;
    expect(breaker.canExecute()).toBe(false);
    now = 1000;
    expect(breaker.currentState).toBe('half-open');
    expect(breaker.canExecute()).toBe(true);
    // Un seul essai autorisé en half-open.
    expect(breaker.canExecute()).toBe(false);

    breaker.recordSuccess();
    expect(breaker.currentState).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });

  it('repasse immédiatement en open si l’essai half-open échoue', () => {
    let now = 0;
    const breaker = new CircuitBreaker({
      failureThreshold: 2,
      resetTimeoutMs: 500,
      now: () => now,
    });
    breaker.recordFailure();
    breaker.recordFailure();
    now = 500;
    expect(breaker.canExecute()).toBe(true);
    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');
    expect(breaker.canExecute()).toBe(false);
    now = 1000;
    expect(breaker.canExecute()).toBe(true);
  });

  it('reset ramène l’état à closed', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');
    breaker.reset();
    expect(breaker.currentState).toBe('closed');
  });
});
