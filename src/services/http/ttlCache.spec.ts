import { describe, expect, it } from 'vitest';
import { TtlCache } from './ttlCache';

describe('TtlCache (client)', () => {
  it('sert une entrée fraîche puis une entrée expirée comme miss mais disponible en stale', () => {
    let now = 1000;
    const cache = new TtlCache<string, number>({ ttlMs: 500, maxEntries: 10, now: () => now });

    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    expect(cache.peekStale('a')).toEqual({ value: 1, expiresAt: 1500, fresh: true });

    now = 1500;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.peekStale('a')).toEqual({ value: 1, expiresAt: 1500, fresh: false });
    expect(cache.size).toBe(1);
  });

  it('évince l’entrée la plus ancienne au-delà de la capacité', () => {
    const cache = new TtlCache<string, number>({ ttlMs: 1000, maxEntries: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 3);
    cache.set('c', 4);

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(3);
    expect(cache.get('c')).toBe(4);
    expect(cache.size).toBe(2);
  });

  it('supporte delete, clear et la désactivation (ttl ou capacité nuls)', () => {
    const cache = new TtlCache<string, number>({ ttlMs: 1000, maxEntries: 10 });
    cache.set('a', 1);
    expect(cache.delete('a')).toBe(true);
    cache.set('b', 2);
    cache.clear();
    expect(cache.size).toBe(0);

    const disabled = new TtlCache<string, number>({ ttlMs: 0, maxEntries: 10 });
    disabled.set('a', 1);
    expect(disabled.get('a')).toBeUndefined();
    expect(disabled.peekStale('a')).toBeUndefined();
  });
});
