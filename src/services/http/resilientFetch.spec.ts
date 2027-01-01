import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAbortError,
  isAbortError,
  isTimeoutError,
  resilientFetch,
} from './resilientFetch';

function okResponse(): Response {
  return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
}

describe('resilientFetch', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sans timeout, transmet le signal externe tel quel', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    const controller = new AbortController();

    const response = await resilientFetch('http://localhost/test', {}, {
      signal: controller.signal,
      fetchImpl,
    });

    expect(response.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('rejette une TimeoutError et annule la requête au-delà de timeoutMs', async () => {
    vi.useFakeTimers();
    let receivedSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn().mockImplementation((_input: unknown, init: RequestInit) => {
      receivedSignal = init.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });

    const promise = resilientFetch('http://localhost/lent', {}, { timeoutMs: 50, fetchImpl });
    const assertion = expect(promise).rejects.toSatisfy((error: unknown) => isTimeoutError(error));
    await vi.advanceTimersByTimeAsync(51);
    await assertion;

    expect(receivedSignal?.aborted).toBe(true);
    expect(fetchImpl.mock.calls[0][1].signal).not.toBeUndefined();
  });

  it('rejette une AbortError immédiatement si le signal externe est déjà abandonné', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn();

    await expect(
      resilientFetch('http://localhost/test', {}, {
        timeoutMs: 100,
        signal: controller.signal,
        fetchImpl,
      }),
    ).rejects.toSatisfy((error: unknown) => isAbortError(error));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('annule la requête sous-jacente quand le signal externe s’abandonne avant le timeout', async () => {
    vi.useFakeTimers();
    let receivedSignal: AbortSignal | undefined;
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockImplementation((_input: unknown, init: RequestInit) => {
      receivedSignal = init.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });

    const promise = resilientFetch('http://localhost/test', {}, {
      timeoutMs: 5_000,
      signal: controller.signal,
      fetchImpl,
    });
    const assertion = expect(promise).rejects.toSatisfy((error: unknown) => isAbortError(error));
    controller.abort();
    await assertion;

    expect(receivedSignal?.aborted).toBe(true);
    // Le timer de timeout a été nettoyé : aucune TimeoutError ne survient ensuite.
    await vi.advanceTimersByTimeAsync(10_000);
  });

  it('retourne la réponse quand elle arrive avant le timeout', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    const response = await resilientFetch('http://localhost/ok', {}, {
      timeoutMs: 1_000,
      fetchImpl,
    });
    expect(response.status).toBe(200);
    expect(createAbortError().name).toBe('AbortError');
  });
});
