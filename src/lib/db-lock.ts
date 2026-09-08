import { randomUUID } from "node:crypto";
import { getClient } from "@/db";

/**
 * Cross-instance mutex over a single DB row. On the stateless neon-http driver
 * each query is its own round-trip, so a session-level `pg_advisory_lock` is
 * released the instant its SELECT returns and cannot guard a multi-statement
 * critical section. This lock lives in the `app_locks` row instead: acquiring is
 * one atomic INSERT … ON CONFLICT, and a lock whose holder crashed is reclaimed
 * automatically after `ttlSeconds`.
 *
 * Everything here is best-effort and never throws. Crucially it FAILS CLOSED —
 * if the lock table can't be reached, `tryAcquireLock` returns null so the
 * caller SKIPS the protected work rather than running it unguarded (the whole
 * point is to avoid the unguarded path).
 *
 * OWNERSHIP: each successful acquire stamps a random `owner` token. `releaseLock`
 * and `refreshLock` are owner-scoped so a holder whose TTL lapsed (and whose lock
 * was reclaimed by someone else) can neither release NOR keep alive the CURRENT
 * holder's lock — the bug that let a stale backfill free a live incremental's
 * lock. A long critical section must call `refreshLock` faster than its TTL so
 * the lock never lapses under it (otherwise a concurrent run reclaims it).
 */

/** The token identifying a lock holder. Opaque — pass it back to release/refresh. */
export type LockToken = string;

/** Claim `key` for `ttlSeconds`. Returns an owner token if this caller now holds
 * it, else null (busy or DB unreachable — fail closed). */
export async function tryAcquireLock(key: string, ttlSeconds: number): Promise<LockToken | null> {
  const token = randomUUID();
  try {
    const { rows } = await getClient().query<{ key: string }>(
      `INSERT INTO app_locks (key, locked_at, owner) VALUES ($1, now(), $3)
       ON CONFLICT (key) DO UPDATE SET locked_at = now(), owner = $3
         WHERE app_locks.locked_at < now() - ($2 || ' seconds')::interval
       RETURNING key`,
      [key, String(Math.max(1, Math.floor(ttlSeconds))), token],
    );
    return rows.length > 0 ? token : null;
  } catch (err) {
    // Fail closed: without a working lock we must not run the critical section.
    console.error(`[db-lock] acquire '${key}' failed (treating as busy):`, err);
    return null;
  }
}

/** Is `key` currently held (within its TTL)? Read-only — for callers that must
 * NOT run alongside the holder but don't want the lock themselves (e.g. live
 * segment evaluation while recompute is rebuilding customer_metrics). Unlike
 * acquire, this fails OPEN: if the lock table can't be read, reads proceed as
 * normal rather than degrading every page on a DB blip. */
export async function isLockHeld(key: string, ttlSeconds: number): Promise<boolean> {
  try {
    const { rows } = await getClient().query<{ key: string }>(
      `SELECT key FROM app_locks WHERE key = $1 AND locked_at > now() - ($2 || ' seconds')::interval`,
      [key, String(Math.max(1, Math.floor(ttlSeconds)))],
    );
    return rows.length > 0;
  } catch (err) {
    console.error(`[db-lock] isLockHeld '${key}' failed (treating as free):`, err);
    return false;
  }
}

/** Keep a held lock alive: push `locked_at` forward, but ONLY while we're still
 * the owner. Returns false if we no longer hold it (someone reclaimed a lapsed
 * lock) — the caller should treat that as "lost the lock" and stop the critical
 * section rather than keep mutating shared state unguarded. */
export async function refreshLock(key: string, token: LockToken, ttlSeconds: number): Promise<boolean> {
  try {
    const { rows } = await getClient().query<{ key: string }>(
      `UPDATE app_locks SET locked_at = now()
       WHERE key = $1 AND owner = $2 AND locked_at > now() - ($3 || ' seconds')::interval
       RETURNING key`,
      [key, token, String(Math.max(1, Math.floor(ttlSeconds)))],
    );
    return rows.length > 0;
  } catch (err) {
    // Treat a failed heartbeat as "still ours" — a transient DB blip shouldn't
    // abort a long backfill; the next heartbeat (or the TTL) resolves it.
    console.error(`[db-lock] refresh '${key}' failed (assuming still held):`, err);
    return true;
  }
}

/** Release `key` by pushing its timestamp into the past so the next acquire wins.
 * Owner-scoped when a token is given: a lapsed holder can't release whoever
 * reclaimed the lock after it. Omit the token only for admin/manual clears. */
export async function releaseLock(key: string, token?: LockToken): Promise<void> {
  try {
    if (token) {
      await getClient().query(`UPDATE app_locks SET locked_at = 'epoch' WHERE key = $1 AND owner = $2`, [key, token]);
    } else {
      await getClient().query(`UPDATE app_locks SET locked_at = 'epoch' WHERE key = $1`, [key]);
    }
  } catch {
    // The TTL stale-reclaim frees it even if this write fails.
  }
}

/** Run `fn` while holding `key`; returns null (without running) if it's busy. */
export async function withDbLock<T>(key: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T | null> {
  const token = await tryAcquireLock(key, ttlSeconds);
  if (!token) return null;
  try {
    return await fn();
  } finally {
    await releaseLock(key, token);
  }
}
