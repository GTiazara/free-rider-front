import { describe, expect, it } from 'vitest';
import { computeRetryDelayMs, runWithRetry } from './retryPolicy';

describe('runWithRetry', () => {
  it('ne réessaie jamais par défaut (attempts = 1)', async () => {
    const operation = async () => {
      throw new Error('échec');
    };
    let calls = 0;
    const wrapped = async () => {
      calls += 1;
      return operation();
    };

    await expect(runWithRetry(wrapped)).rejects.toThrow('échec');
    expect(calls).toBe(1);
  });

  it('réessaie jusqu’au succès avec un backoff exponentiel déterministe', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const result = await runWithRetry(
      async attempt => {
        calls += 1;
        if (attempt < 3) throw new Error(`échec ${attempt}`);
        return 'ok';
      },
      {
        attempts: 3,
        baseDelayMs: 300,
        jitterRatio: 0,
        sleep: async ms => {
          sleeps.push(ms);
        },
      },
    );

    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(sleeps).toEqual([300, 600]);
  });

  it('applique le jitter borné et plafonne au délai maximal', () => {
    expect(computeRetryDelayMs(1, { baseDelayMs: 100, jitterRatio: 0.2, random: () => 0.5 })).toBe(110);
    expect(computeRetryDelayMs(4, { baseDelayMs: 300, maxDelayMs: 1000, jitterRatio: 0, random: () => 0 })).toBe(1000);
    // 300 × 2² = 1200, majoré de 20 % (jitter borné) sans dépasser maxDelayMs (3000).
    expect(computeRetryDelayMs(3, { baseDelayMs: 300, jitterRatio: 0.2, random: () => 1 })).toBe(1440);
    expect(computeRetryDelayMs(3, { baseDelayMs: 300, maxDelayMs: 1300, jitterRatio: 0.2, random: () => 1 })).toBe(1300);
  });

  it('s’arrête immédiatement si shouldRetry refuse l’erreur', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    await expect(
      runWithRetry(
        async () => {
          calls += 1;
          throw new Error('non transitoire');
        },
        {
          attempts: 5,
          baseDelayMs: 10,
          sleep: async ms => {
            sleeps.push(ms);
          },
          shouldRetry: () => false,
        },
      ),
    ).rejects.toThrow('non transitoire');
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('propage la dernière erreur après épuisement des tentatives', async () => {
    let calls = 0;
    await expect(
      runWithRetry(
        async () => {
          calls += 1;
          throw new Error(`échec ${calls}`);
        },
        { attempts: 3, baseDelayMs: 1, jitterRatio: 0, sleep: async () => undefined },
      ),
    ).rejects.toThrow('échec 3');
    expect(calls).toBe(3);
  });
});
