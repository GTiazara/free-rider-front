export interface TtlCacheOptions {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}

export interface StaleEntry<V> {
  value: V;
  expiresAt: number;
  fresh: boolean;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Cache TTL générique côté client (Repository/Cache) : borné en taille,
 * horloge injectable et conservation des entrées expirées pour permettre un
 * repli « stale » lorsque le réseau est indisponible.
 */
export class TtlCache<K, V> {
  private readonly entries = new Map<K, Entry<V>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: TtlCacheOptions) {
    this.ttlMs =
      Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? Math.trunc(options.ttlMs) : 0;
    this.maxEntries =
      Number.isFinite(options.maxEntries) && options.maxEntries > 0
        ? Math.trunc(options.maxEntries)
        : 0;
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: K): V | undefined {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return undefined;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) return undefined;
    return entry.value;
  }

  /** Retourne l'entrée même si elle est expirée (pour le repli stale). */
  peekStale(key: K): StaleEntry<V> | undefined {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return undefined;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    return {
      value: entry.value,
      expiresAt: entry.expiresAt,
      fresh: this.now() < entry.expiresAt,
    };
  }

  set(key: K, value: V): void {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return;
    if (this.entries.has(key)) this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as K | undefined;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  delete(key: K): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
