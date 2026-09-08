/**
 * How we actually talk to Redis. Two transports, one interface.
 *
 *  - **REST** (Upstash / Vercel KV): a plain HTTPS POST of a command array. No
 *    connection to hold, which is why it is the better fit for serverless and
 *    why it stays the preferred path when configured.
 *  - **TCP** (`redis://` / `rediss://`, e.g. Redis Cloud): the normal wire
 *    protocol, via ioredis.
 *
 * The TCP path exists because a `redis://` URL is what most managed Redis
 * providers hand you, and requiring a REST-capable provider would have meant
 * either a second Redis or no shared cache at all.
 *
 * Serverless caveats, handled here rather than left to bite:
 *  - The client is created ONCE per instance and reused across invocations on a
 *    warm function. A cold start pays one connect.
 *  - `enableOfflineQueue: false` so a command fails immediately when the socket
 *    is down instead of queueing until the function times out. The circuit
 *    breaker in redis.ts then stops calling for a cool-down.
 *  - ioredis is imported dynamically so its ~300 KB is parsed only by an
 *    invocation that actually uses Redis, not on every cold start of the ~20
 *    route handlers that merely import the rate limiter.
 *  - An `error` listener is always attached: an unhandled 'error' event on an
 *    ioredis client crashes the process.
 */
import type { Redis as RedisClient } from "ioredis";

export type TransportKind = "rest" | "tcp" | "none";

export interface RestConfig {
  url: string;
  token: string;
}

/** REST endpoint from Vercel-KV or native-Upstash naming. */
export function restConfig(): RestConfig | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

/**
 * Wire-protocol URL, from any of the names providers and hosts commonly use.
 * Only `redis:`/`rediss:` are accepted — an `https:` URL here is a REST endpoint
 * pasted into the wrong variable, and connecting a RESP client to it would hang
 * until the timeout on every call.
 */
export function tcpUrl(): string | null {
  const raw =
    process.env.REDIS_URL ||
    process.env.REDIS_TLS_URL ||
    process.env.REDISCLOUD_URL ||
    process.env.REDIS_CONNECTION_STRING;
  if (!raw) return null;
  try {
    const proto = new URL(raw).protocol;
    return proto === "redis:" || proto === "rediss:" ? raw : null;
  } catch {
    return null;
  }
}

/** Which transport is configured. REST wins when both are: no socket to keep. */
export function transportKind(): TransportKind {
  if (restConfig()) return "rest";
  if (tcpUrl()) return "tcp";
  return "none";
}

/** Host:port of the TCP endpoint, for the admin page. Never the password. */
export function tcpEndpoint(): string | null {
  const raw = tcpUrl();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return null;
  }
}

// --- TCP client (module-level, reused across invocations on a warm instance) ---
let client: RedisClient | null = null;
let connecting: Promise<RedisClient | null> | null = null;

async function getClient(connectTimeoutMs: number): Promise<RedisClient | null> {
  if (client) return client;
  if (connecting) return connecting;
  const url = tcpUrl();
  if (!url) return null;

  connecting = (async () => {
    try {
      const { default: Redis } = await import("ioredis");
      const c = new Redis(url, {
        lazyConnect: true,
        // Fail the command, don't queue it: a serverless invocation cannot wait
        // out a reconnect, and the caller always has a fallback.
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        connectTimeout: connectTimeoutMs,
        // Background reconnects, but never a tight loop.
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      });
      // Mandatory: an unhandled 'error' event on an ioredis client is fatal to
      // the process. The circuit breaker upstream decides what to do about it.
      c.on("error", () => {});
      await c.connect();
      client = c;
      return c;
    } catch {
      return null;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

/**
 * Send one command over TCP. Returns null on any failure, matching the REST
 * path's contract, so callers keep their existing fallback behaviour.
 */
export async function tcpCommand(args: (string | number)[], timeoutMs: number): Promise<unknown> {
  const c = await getClient(timeoutMs);
  if (!c) throw new Error("redis: no connection");
  const [cmd, ...rest] = args.map(String);
  // Races the command against the deadline so one hung socket cannot hold a
  // serverless invocation open until the platform kills it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      c.call(cmd, ...rest),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`redis ${cmd} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
