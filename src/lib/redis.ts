import {
  restConfig,
  tcpCommand,
  tcpEndpoint,
  transportKind,
  type RestConfig,
  type TransportKind,
} from "@/lib/redis-transport";

/**
 * Distributed rate limiting over Redis (Upstash, or Vercel KV
 * which is Upstash under the hood), with a per-instance in-memory fallback when
 * Redis isn't configured or is momentarily unreachable.
 *
 * Graceful-off (charter): absent the env vars, every limiter uses the in-memory
 * bucket — behaviour is exactly the per-instance limiter we had before. When the
 * REST vars ARE present (injected by the Vercel Redis/KV integration), limits
 * become global across serverless instances, which is what actually stops a
 * distributed brute-force.
 *
 * No SDK dependency — the Upstash REST API is a plain POST of a command array.
 * Works in Node route handlers (the only place we use it) and the edge alike.
 */

/** True when SOME Redis is configured — REST or wire protocol. Limits and cache
 * are then global across instances rather than per-instance. */
export function redisConfigured(): boolean {
  return transportKind() !== "none";
}

/**
 * Circuit breaker.
 *
 * Every call has a 5s timeout, and callers treat null as "not cached" — so a
 * Redis that is configured but broken (expired token, Upstash 429, network
 * partition) does not merely lose the cache: it makes every read PAY that
 * timeout first. A page with a dozen cached reads then takes a minute, which
 * presents to the user as the page never loading. That is strictly worse than
 * having no Redis at all.
 *
 * After a few consecutive failures we stop calling for a cool-down and answer
 * null immediately, so callers fall back to their in-memory path at full speed.
 * One probe after the cool-down re-opens it, so recovery needs no intervention.
 */
const breaker = { failures: 0, openUntil: 0 };
const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 30_000;

/** Configured AND not currently circuit-broken. Callers that keep a local
 * fallback should branch on this, not on `redisConfigured()`. */
export function redisAvailable(): boolean {
  return transportKind() !== "none" && Date.now() >= breaker.openUntil;
}

/** Breaker + transport state, for the Super Admin cache page. */
export function redisHealth(): {
  configured: boolean;
  healthy: boolean;
  pausedForMs: number;
  transport: TransportKind;
  endpoint: string | null;
} {
  const transport = transportKind();
  const pausedForMs = Math.max(0, breaker.openUntil - Date.now());
  return {
    configured: transport !== "none",
    healthy: transport !== "none" && pausedForMs === 0,
    pausedForMs,
    transport,
    // Host only — never the credential.
    endpoint: transport === "tcp" ? tcpEndpoint() : transport === "rest" ? hostOfRest() : null,
  };
}

function hostOfRest(): string | null {
  const cfg = restConfig();
  if (!cfg) return null;
  try {
    return new URL(cfg.url).hostname;
  } catch {
    return null;
  }
}

/**
 * Low-level Redis command over the REST endpoint. Returns null when Redis isn't
 * configured or the call errors — callers that need durability must handle null
 * (e.g. presence falls back to a per-instance memory store).
 */
export async function redisCmd(args: (string | number)[], timeoutMs = 5_000): Promise<unknown | null> {
  const kind = transportKind();
  if (kind === "none") return null;
  // Circuit open — answer immediately so the caller uses its fallback instead of
  // queueing behind another timeout.
  if (Date.now() < breaker.openUntil) return null;
  try {
    const result =
      kind === "rest" ? await command(restConfig()!, args, timeoutMs) : await tcpCommand(args, timeoutMs);
    breaker.failures = 0;
    return result;
  } catch {
    if (++breaker.failures >= BREAKER_THRESHOLD) {
      breaker.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
      breaker.failures = 0;
      console.error(
        `[redis] unreachable — pausing calls for ${BREAKER_COOLDOWN_MS / 1000}s and using per-instance memory`,
      );
    }
    return null;
  }
}

async function command(cfg: RestConfig, args: (string | number)[], timeoutMs = 5_000): Promise<unknown> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`redis ${args[0]} → HTTP ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(`redis ${args[0]} → ${data.error}`);
  return data.result;
}

// --- per-instance in-memory fallback ---
const memBuckets = new Map<string, { count: number; resetAt: number }>();
function memoryLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const b = memBuckets.get(key);
  if (!b || now > b.resetAt) {
    memBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { ok: true, remaining: limit - 1, backend: "memory" };
  }
  b.count++;
  return { ok: b.count <= limit, remaining: Math.max(0, limit - b.count), backend: "memory" };
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  backend: "redis" | "memory";
}

/**
 * Fixed-window counter. Returns `ok: false` once more than `limit` calls land on
 * the same key within `windowSeconds`. Fails OPEN to the in-memory bucket on any
 * Redis error — a limiter must never lock everyone out because the backend
 * blipped, and the memory bucket still bounds per-instance abuse.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const k = `rl:${key}`;
  // Through redisCmd, so this works over EITHER transport and honours the
  // circuit breaker — a dead Redis must not make every login pay a timeout.
  if (!redisAvailable()) return memoryLimit(k, limit, windowSeconds);
  const raw = await redisCmd(["INCR", k]);
  // Explicit null check: redisCmd returns null on failure, and Number(null) is
  // 0, which is finite — treating a failure as "zero requests so far" would
  // hand out an unlimited allowance every time Redis blipped.
  if (raw == null) return memoryLimit(k, limit, windowSeconds);
  const n = Number(raw);
  if (!Number.isFinite(n)) return memoryLimit(k, limit, windowSeconds);
  // `EXPIRE … NX` sets the TTL only when the key has none — so the window stays
  // FIXED (not refreshed each hit), yet a missing TTL self-heals on the next
  // call if a prior EXPIRE ever failed. Without this a dropped first-hit EXPIRE
  // would leave the counter with no TTL and rate-limit that key forever.
  await redisCmd(["EXPIRE", k, windowSeconds, "NX"]);
  return { ok: n <= limit, remaining: Math.max(0, limit - n), backend: "redis" };
}

/**
 * Check-only: has this key already reached `limit` in the current window, WITHOUT
 * incrementing it? Used to gate an action on prior *failed* attempts so a request
 * that never reaches the attempt (blocked at an earlier step) can't burn the quota.
 * Fails OPEN (returns false) on any Redis error — never lock out on a backend blip.
 */
export async function rateLimitExceeded(key: string, limit: number): Promise<boolean> {
  const k = `rl:${key}`;
  if (!redisAvailable()) {
    const b = memBuckets.get(k);
    return b != null && Date.now() <= b.resetAt && b.count >= limit;
  }
  const v = await redisCmd(["GET", k]);
  // null = no key OR the call failed; both mean "no evidence of prior attempts",
  // and this check fails OPEN by design — never lock someone out on a blip.
  const n = v == null ? 0 : Number(v);
  return Number.isFinite(n) && n >= limit;
}

/** Clear a limiter key (e.g. after a successful sign-in). Best-effort. */
export async function rateLimitReset(key: string): Promise<void> {
  const k = `rl:${key}`;
  memBuckets.delete(k);
  // Best-effort: redisCmd already swallows failures, and a stale counter only
  // means the next window starts a touch early.
  await redisCmd(["DEL", k]);
}
