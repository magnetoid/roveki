/**
 * Small read-through cache for expensive, store-wide read paths (dashboard KPIs,
 * analytics aggregates, company rollups). The whole app is `force-dynamic`, so
 * Next's built-in data cache never engages — this is the explicit layer that
 * stops us recomputing the same heavy SQL on every page view.
 *
 * Graceful-off (charter), mirroring src/lib/redis.ts:
 *   - When a Redis REST endpoint IS configured, values live in Redis with a TTL,
 *     so the cache is shared across serverless instances and a `bustCache` on one
 *     instance clears it everywhere.
 *   - When it is NOT configured, values live in a bounded per-instance Map with
 *     the same TTL. A warm Vercel instance still serves repeats from memory; a
 *     bust only clears the local instance. This is a pure optimisation — never a
 *     correctness dependency.
 *
 * Values are ALWAYS JSON round-tripped (even in the memory path) so a cached
 * result is byte-identical regardless of backend — no Date-vs-string divergence
 * between "Redis configured" and "not". Only cache store-wide data: anything
 * scoped to a viewer/user (private mailboxes, per-user feeds) must NOT pass
 * through here.
 */
import { redisCmd, redisConfigured, redisAvailable, redisHealth } from "@/lib/redis";
import { MemoryCache, SingleFlight } from "@/lib/cache-store";

const PREFIX = "cache:";

/**
 * Every namespace this cache uses, and what invalidates it.
 *
 * Declared rather than discovered so the admin page can offer a namespace with
 * nothing currently in it, and — more importantly — so the clear endpoint has an
 * allow-list. The cache shares a Redis keyspace with rate-limit and lock keys;
 * clearing by arbitrary prefix could delete a lock a running sync depends on.
 */
export const CACHE_NAMESPACES = ["analytics", "pulse", "company", "orders", "segments", "segstrategy"] as const;
export type CacheNamespace = (typeof CACHE_NAMESPACES)[number];

/** Plain-English description of each namespace, for the admin page. */
export const CACHE_NAMESPACE_INFO: Record<CacheNamespace, { label: string; detail: string }> = {
  analytics: { label: "Analytics", detail: "The whole Analytics page — cohorts, acquisition, cadence and AOV histograms, product/brand/region/top-customer leaderboards, RFM, profitability, cross-sell and the assisted-sales split. Cleared after every sync, recompute and product-cost import." },
  pulse: { label: "Store Pulse", detail: "Dashboard KPIs and the revenue/orders trend. Cleared after every sync and recompute." },
  company: { label: "Companies", detail: "Per-company rollups. Cleared after a sync, a recompute, an audited change and inbound mail." },
  orders: { label: "Orders", detail: "Order status counts for the Orders page filters. Cleared after every sync and recompute." },
  segments: { label: "Segment counts", detail: "Live member counts. Keyed by each segment's own updated-at, so an edit invalidates it immediately; 60s TTL otherwise." },
  segstrategy: { label: "Segment strategies", detail: "AI-written strategy per segment — expensive to produce, so held for 7 days. Keyed by the segment's updated-at and re-runnable on demand." },
};

// Per-instance fallback (bounded, TTL'd, LRU) and load de-duplication. Both live
// in @/lib/cache-store so they can be tested directly — `cached()` below
// short-circuits in test mode, which would otherwise make them unreachable.
const mem = new MemoryCache();
const flight = new SingleFlight();

/** Most SCAN pages one bust will walk before giving up and leaving the rest to
 * their TTL. 40 × COUNT 200 covers a keyspace far larger than this cache ever
 * holds, while bounding the worst case to a fixed number of round trips. */
const BUST_MAX_PAGES = 40;

// --- effectiveness counters -------------------------------------------------
// Deliberately in-process and NOT written to Redis: counting a hit would cost an
// extra round trip on the very path this layer exists to make cheap. On
// serverless that makes them per-instance and short-lived, so the admin page
// labels them as such rather than implying a global hit rate. The globally true
// number is the key inventory below, which comes straight from Redis.
const counters = { hits: 0, misses: 0, since: Date.now() };

export interface CacheCounters {
  hits: number;
  misses: number;
  since: number;
}

/** Hit/miss counts for THIS instance since it started. */
export function cacheCounters(): CacheCounters {
  return { ...counters };
}

/**
 * A cache lookup that takes seconds is worse than a miss — the whole point is to
 * be faster than recomputing. Well under the shared 5s default, so a degraded
 * Redis costs a fraction of a page's budget rather than all of it.
 */
const CACHE_REDIS_TIMEOUT_MS = 1_500;

async function readRaw(key: string): Promise<string | null> {
  // `redisAvailable()`, not `redisConfigured()`: when the breaker is open we want
  // the memory path, not a null that pretends the cache is simply cold.
  if (redisAvailable()) {
    const v = await redisCmd(["GET", key], CACHE_REDIS_TIMEOUT_MS);
    if (typeof v === "string") return v;
    // Redis answered nothing (miss, or a failure the breaker is counting). The
    // local map may still hold it, and reading it costs nothing.
  }
  return mem.get(key);
}

async function writeRaw(key: string, value: string, ttlSeconds: number): Promise<void> {
  if (redisAvailable()) {
    await redisCmd(["SET", key, value, "EX", ttlSeconds], CACHE_REDIS_TIMEOUT_MS);
    return;
  }
  mem.set(key, value, ttlSeconds);
}

/**
 * Loads currently in flight, so N concurrent callers for the same key run the
 * loader ONCE.
 *
 * Without this, every cache expiry or bust is a stampede: the dashboard fires
 * nine analytics queries at once, all miss, and all nine run the same expensive
 * SQL simultaneously — the moment the database is least able to absorb it. The
 * map holds a promise, not a value, so nothing is cached that the loader has not
 * successfully produced.
 */
/**
 * Read-through: return the cached value for `key`, or run `loader`, cache its
 * result for `ttlSeconds`, and return it. A cache read/write failure is never
 * fatal — on any miss (including a corrupt entry or a Redis blip) the loader
 * runs and the fresh value is returned, so behaviour degrades to "no cache".
 */
export async function cached<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
  // Tests must see live data: a unit test seeds rows between two calls of the
  // same wrapped query, and a warm cache would hand back the pre-seed result.
  // (Still JSON round-tripped below so tests exercise prod-faithful shapes.)
  const testMode = Boolean(process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT);
  const k = PREFIX + key;
  if (!testMode) {
    const hit = await readRaw(k);
    if (hit !== null) {
      try {
        const parsed = JSON.parse(hit) as T;
        counters.hits++;
        return parsed;
      } catch {
        // Corrupt entry — fall through and recompute. Counted as a miss below,
        // which is what it costs us.
      }
    }
    counters.misses++;
  }
  // Join an identical load already running rather than starting a second one.
  // Skipped in test mode, where every call must see live data.
  const { value, joined } = testMode
    ? { value: await loader(), joined: false }
    : await flight.run(k, loader);
  const json = JSON.stringify(value);
  // JSON.stringify(undefined) is undefined — nothing cacheable; hand it back raw.
  if (json === undefined) return value;
  if (!testMode && !joined) await writeRaw(k, json, ttlSeconds);
  // Round-trip the MISS result too: a hit returns parsed JSON (Dates are ISO
  // strings), so the first render must see the identical shape — previously
  // consumers got live Date objects on a miss and strings on every hit, a
  // heisenbug that only appeared once the cache warmed (audit C7).
  return JSON.parse(json) as T;
}

/**
 * Invalidate every cache entry whose key starts with one of the given namespace
 * prefixes (e.g. `bustCache("pulse", "analytics")`). Call this the moment the
 * underlying data changes — a completed Woo sync or analytics recompute — so a
 * short TTL isn't the only thing keeping the dashboard fresh. Best-effort: a
 * backend error just means the stale entries live out their TTL.
 */
export async function bustCache(...prefixes: string[]): Promise<void> {
  const patterns = prefixes.map((p) => PREFIX + p);

  // Memory path (also runs alongside Redis so a locally-warmed entry is cleared).
  mem.deleteByPrefix(patterns);

  if (!redisConfigured()) return;
  try {
    for (const pat of patterns) {
      let cursor = "0";
      let pages = 0;
      // SCAN (not KEYS) so a large shared keyspace never blocks; MATCH filters to
      // our namespace, so rate-limit keys and other cache namespaces are untouched.
      //
      // Page-capped. Each SCAN is a separate HTTPS round trip, and a slow or
      // rate-limited Redis makes each one take seconds; unbounded, this loop
      // could out-live the request that started it. Stopping early only means
      // some entries live out their TTL, which is exactly what the TTL is for.
      do {
        const res = (await redisCmd(["SCAN", cursor, "MATCH", `${pat}*`, "COUNT", 200])) as
          | [string, string[]]
          | null;
        if (!res) break;
        cursor = res[0];
        const keys = res[1] ?? [];
        if (keys.length) await redisCmd(["DEL", ...keys]);
      } while (cursor !== "0" && ++pages < BUST_MAX_PAGES);
    }
  } catch {
    // Best-effort — the TTL is the backstop.
  }
}

export interface CacheInventory {
  /** "redis" = shared across every instance; "memory" = this instance only. */
  backend: "redis" | "memory";
  /** Live entries, grouped by the namespace before the first colon. */
  namespaces: { name: string; keys: number; bytes: number | null }[];
  total: number;
  /** True when the count is a per-instance figure rather than the whole app. */
  perInstance: boolean;
  /** Redis reachability. `configured && !healthy` is the dangerous state: a
   * shared cache was set up but isn't answering, so the app has quietly dropped
   * to per-instance memory. Nothing surfaced that before. */
  redis: ReturnType<typeof redisHealth>;
}

/** Namespace = the first key segment, e.g. `cache:pulse:kpis:…` → "pulse". */
function namespaceOf(fullKey: string): string {
  const rest = fullKey.startsWith(PREFIX) ? fullKey.slice(PREFIX.length) : fullKey;
  const i = rest.indexOf(":");
  return i === -1 ? rest : rest.slice(0, i);
}

/**
 * What is in the cache right now, for the Super Admin page.
 *
 * With Redis this is the whole app's cache and is the number worth trusting.
 * Without it, each serverless instance holds its own Map, so this reports only
 * the instance that happened to serve the request — `perInstance` says so, and
 * the page must not present it as an app-wide figure.
 *
 * Read-only and bounded: SCAN in pages rather than KEYS, and it stops after a
 * fixed number of pages so an unexpectedly large keyspace can never turn an
 * admin page view into a long-running Redis walk.
 */
export async function cacheInventory(): Promise<CacheInventory> {
  const health = redisHealth();
  const group = new Map<string, { keys: number; bytes: number }>();
  const add = (key: string, bytes: number) => {
    const ns = namespaceOf(key);
    const cur = group.get(ns) ?? { keys: 0, bytes: 0 };
    cur.keys++;
    cur.bytes += bytes;
    group.set(ns, cur);
  };

  // Not configured, or configured but circuit-broken — either way the live cache
  // is this instance's Map, and that is what must be reported.
  if (!redisAvailable()) {
    for (const e of mem.entries()) add(e.key, e.bytes);
    return {
      backend: "memory",
      namespaces: [...group].map(([name, v]) => ({ name, keys: v.keys, bytes: v.bytes })).sort((a, b) => b.keys - a.keys),
      total: [...group.values()].reduce((n, v) => n + v.keys, 0),
      perInstance: true,
      redis: health,
    };
  }

  const MAX_PAGES = 40;
  let cursor = "0";
  let pages = 0;
  try {
    do {
      const res = (await redisCmd(["SCAN", cursor, "MATCH", `${PREFIX}*`, "COUNT", 200])) as
        | [string, string[]]
        | null;
      if (!res) break;
      cursor = res[0];
      // Sizes would need a STRLEN per key — a round trip each, on a page whose
      // whole point is that the app is slow. Counts only.
      for (const key of res[1] ?? []) add(key, 0);
    } while (cursor !== "0" && ++pages < MAX_PAGES);
  } catch {
    // Best-effort: an unreachable Redis reports what it managed to read.
  }
  return {
    backend: "redis",
    namespaces: [...group].map(([name, v]) => ({ name, keys: v.keys, bytes: null })).sort((a, b) => b.keys - a.keys),
    total: [...group.values()].reduce((n, v) => n + v.keys, 0),
    perInstance: false,
    redis: health,
  };
}

/** Stable cache-key fragment for a reporting window, bucketed to the minute so a
 * "now"-anchored range (the default dashboard view) still hits within its TTL
 * instead of minting a fresh key every request. */
export function windowKey(from: Date, to: Date): string {
  const bucket = (d: Date) => Math.floor(d.getTime() / 60_000);
  return `${bucket(from)}:${bucket(to)}`;
}
