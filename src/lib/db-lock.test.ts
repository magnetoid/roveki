import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Cross-instance lock ownership. The bug this guards: a holder whose TTL lapsed
 * (and whose lock was reclaimed by someone else) must NOT be able to release or
 * keep alive the CURRENT holder's lock — that's what let a stale backfill free a
 * live incremental's lock, collapsing mutual exclusion. TTL lapses are simulated
 * by ageing app_locks.locked_at directly (deterministic, no sleeps).
 *
 * Runs against the REAL migrated schema (shared test fixture) rather than a
 * hand-rolled app_locks DDL — so a schema change to app_locks is seen here.
 */
let pg: PGlite;
let mod: typeof import("./db-lock");

before(async () => {
  ({ pg } = await installTestDb());
  mod = await import("./db-lock");
});

after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
});

/** Push a lock's timestamp far enough into the past that its TTL has lapsed. */
async function age(key: string, seconds: number) {
  await pg.query(`UPDATE app_locks SET locked_at = now() - ($2 || ' seconds')::interval WHERE key = $1`, [key, String(seconds)]);
}

test("acquire returns a token; a second acquire while held is refused", async () => {
  const a = await mod.tryAcquireLock("woo-sync", 600);
  assert.ok(a, "first acquire should hold the lock");
  const b = await mod.tryAcquireLock("woo-sync", 600);
  assert.equal(b, null, "second acquire while held must be refused");
});

test("a lapsed holder cannot release the CURRENT holder's lock", async () => {
  const stale = await mod.tryAcquireLock("woo-sync", 600);
  assert.ok(stale);
  await age("woo-sync", 700); // stale holder's TTL lapsed
  const fresh = await mod.tryAcquireLock("woo-sync", 600); // someone else reclaims
  assert.ok(fresh, "the lapsed lock should be reclaimable");

  // The stale holder finishes and releases with ITS token — must be a no-op.
  await mod.releaseLock("woo-sync", stale!);
  assert.equal(await mod.isLockHeld("woo-sync", 600), true, "fresh holder's lock must survive the stale release");

  // The fresh holder can still release its own lock.
  await mod.releaseLock("woo-sync", fresh!);
  assert.equal(await mod.isLockHeld("woo-sync", 600), false);
});

test("refresh keeps the owner's lock alive but is a no-op for a stale token", async () => {
  const mine = await mod.tryAcquireLock("recompute", 600);
  assert.ok(mine);
  await age("recompute", 300); // half the TTL elapsed
  assert.equal(await mod.refreshLock("recompute", mine!, 600), true, "owner refresh should succeed");
  // After a refresh the lock is young again → a would-be reclaimer is refused.
  assert.equal(await mod.tryAcquireLock("recompute", 600), null);

  // A stale token can't extend a lock it no longer owns.
  await age("recompute", 700);
  const other = await mod.tryAcquireLock("recompute", 600);
  assert.ok(other, "reclaimable after lapse");
  assert.equal(await mod.refreshLock("recompute", mine!, 600), false, "stale token must not refresh");
});
