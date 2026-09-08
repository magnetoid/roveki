/**
 * The two mechanical parts of the cache, separated so they can be tested
 * directly: the per-instance LRU that backs the no-Redis fallback, and
 * single-flight de-duplication of concurrent loads.
 *
 * They live apart from cache.ts because `cached()` deliberately short-circuits
 * in test mode (a test that seeds rows between two calls must see live data), so
 * neither behaviour is reachable through the public API under `node --test`.
 * Both are subtle enough to be worth pinning: one evicts, the other decides how
 * many times an expensive query runs.
 */

interface MemEntry {
  value: string;
  expiresAt: number;
}

export const MEM_MAX = 500;

/**
 * Bounded, TTL'd, least-recently-used map.
 *
 * LRU rather than insertion order matters: a JS Map iterates in INSERTION order,
 * so evicting `keys().next()` drops the oldest-inserted entry — which in a cache
 * is typically the HOTTEST one, inserted first precisely because it is asked for
 * first. Every read re-inserts to keep Map order equal to recency order.
 */
export class MemoryCache {
  private readonly mem = new Map<string, MemEntry>();

  constructor(private readonly max: number = MEM_MAX) {}

  get(key: string, now = Date.now()): string | null {
    const e = this.mem.get(key);
    if (!e) return null;
    if (now > e.expiresAt) {
      this.mem.delete(key);
      return null;
    }
    this.mem.delete(key);
    this.mem.set(key, e); // move to the tail — most recently used
    return e.value;
  }

  set(key: string, value: string, ttlSeconds: number, now = Date.now()): void {
    if (this.mem.size >= this.max && !this.mem.has(key)) {
      for (const [k, v] of this.mem) if (now > v.expiresAt) this.mem.delete(k);
      // Still full after pruning expired → drop the least recently used.
      if (this.mem.size >= this.max) {
        const lru = this.mem.keys().next().value;
        if (lru !== undefined) this.mem.delete(lru);
      }
    }
    this.mem.delete(key); // a refresh also counts as recent use
    this.mem.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
  }

  /** Drop every key starting with one of these prefixes. Returns how many went. */
  deleteByPrefix(prefixes: string[]): number {
    let n = 0;
    for (const key of [...this.mem.keys()]) {
      if (prefixes.some((p) => key.startsWith(p))) {
        this.mem.delete(key);
        n++;
      }
    }
    return n;
  }

  /** Live (unexpired) entries, for the admin inventory. */
  entries(now = Date.now()): { key: string; bytes: number }[] {
    const out: { key: string; bytes: number }[] = [];
    for (const [key, e] of this.mem) {
      if (now > e.expiresAt) continue;
      out.push({ key, bytes: e.value.length });
    }
    return out;
  }

  get size(): number {
    return this.mem.size;
  }
}

/**
 * Run `loader` once per key, sharing the in-flight promise with every concurrent
 * caller.
 *
 * Without it, each cache expiry or bust is a stampede: the dashboard fires nine
 * analytics queries at once, all miss together, and all nine run the same
 * expensive SQL simultaneously — exactly when the database can least absorb it.
 *
 * The map holds the promise, not the value, and is cleared in `finally` so a
 * rejected load never poisons later callers.
 */
export class SingleFlight {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  async run<T>(key: string, loader: () => Promise<T>): Promise<{ value: T; joined: boolean }> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) return { value: await existing, joined: true };
    const p = loader();
    this.inFlight.set(key, p);
    try {
      return { value: await p, joined: false };
    } finally {
      this.inFlight.delete(key);
    }
  }

  get pending(): number {
    return this.inFlight.size;
  }
}
