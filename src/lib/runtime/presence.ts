/**
 * Ephemeral on-site presence — who is on the connected store right now and what
 * page they're viewing. Fed by the tracking embed's heartbeat (~20s) and read by
 * the CRM's "Live" view. Backed by Redis with a short TTL so "online" expires on
 * its own (no cleanup cron); without Redis it falls back to a per-instance memory
 * map (best-effort — only heartbeats that reach this serverless instance).
 */
import { redisCmd, redisConfigured } from "@/lib/redis";

const TTL_SECONDS = 60; // a heartbeat keeps a visitor "online" this long
const IDX = "presence:idx";
const detailKey = (k: string) => `presence:d:${k}`;

export interface Presence {
  /** Stable per-visitor key: "e:<email>" when identified, else "v:<visitorId>". */
  key: string;
  email?: string;
  name?: string;
  wpUserId?: string;
  page?: string;
  title?: string;
  anon: boolean;
  /** ms epoch of the last heartbeat. */
  at: number;
}

// Per-instance fallback when Redis isn't configured.
const mem = new Map<string, Presence>();

export async function recordPresence(p: Omit<Presence, "at">): Promise<void> {
  const rec: Presence = { ...p, at: Date.now() };
  if (!redisConfigured()) {
    mem.set(rec.key, rec);
    return;
  }
  await redisCmd(["SET", detailKey(rec.key), JSON.stringify(rec), "EX", TTL_SECONDS]);
  await redisCmd(["ZADD", IDX, rec.at, rec.key]);
  // Self-trim on write so the index doesn't grow unbounded when nobody is reading
  // the Live view: drop members older than the window, and let the whole index key
  // expire once heartbeats stop (readers still prune too, in listPresence).
  await redisCmd(["ZREMRANGEBYSCORE", IDX, "-inf", `(${rec.at - TTL_SECONDS * 1000}`]);
  await redisCmd(["EXPIRE", IDX, String(TTL_SECONDS * 2)]);
}

export async function listPresence(): Promise<Presence[]> {
  const cutoff = Date.now() - TTL_SECONDS * 1000;
  if (!redisConfigured()) {
    for (const [k, v] of mem) if (v.at < cutoff) mem.delete(k);
    return [...mem.values()].sort((a, b) => b.at - a.at);
  }
  // Drop stale members, then read everyone seen within the window.
  await redisCmd(["ZREMRANGEBYSCORE", IDX, "-inf", `(${cutoff}`]);
  const keys = (await redisCmd(["ZRANGEBYSCORE", IDX, cutoff, "+inf"])) as string[] | null;
  if (!keys || keys.length === 0) return [];
  const raw = (await redisCmd(["MGET", ...keys.map(detailKey)])) as (string | null)[] | null;
  if (!raw) return [];
  const out: Presence[] = [];
  for (const s of raw) {
    if (!s) continue;
    try {
      out.push(JSON.parse(s) as Presence);
    } catch {
      /* skip a corrupt entry */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Presence for one contact (by email), or null if they're not currently on the site. */
export async function getPresenceFor(email: string): Promise<Presence | null> {
  const k = `e:${email.toLowerCase()}`;
  const cutoff = Date.now() - TTL_SECONDS * 1000;
  if (!redisConfigured()) {
    const v = mem.get(k);
    return v && v.at >= cutoff ? v : null;
  }
  const raw = (await redisCmd(["GET", detailKey(k)])) as string | null;
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Presence;
    return p.at >= cutoff ? p : null;
  } catch {
    return null;
  }
}
