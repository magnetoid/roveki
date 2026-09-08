import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE WATCHDOG THAT COULD NOT FIRE — 2026-08-01 → 2026-08-07.
 *
 * Every customer figure in the app was frozen for seven days. `checkDataFreshness`
 * — the function whose entire job is to notice exactly that — reported healthy
 * the whole time, and could not have done anything else.
 *
 * It decided staleness from `pendingAgeMs()`: "how long has QUEUED work been
 * waiting". Two separate things make that read zero:
 *
 *   1. nothing was queued, and
 *   2. in production there was no `sync_state` row for `recompute` AT ALL —
 *      verified on 2026-08-07, and still absent immediately after a successful
 *      nightly rebuild, because `runPipeline` never recorded its successes.
 *
 * `pendingSince ? … : 0` turns both into **0 = perfectly fresh**. Absence read
 * as health. That is the same shape as `Number(null) === 0` turning "no delivery
 * quote" into FREE DELIVERY, and as an unescaped `%` becoming a LIKE wildcard:
 * a missing value silently taking the most permissive meaning available.
 *
 * The signal now comes from `customer_metrics.computed_at` — the data itself,
 * not a marker about the data — and absence of it means STALE.
 *
 * Every test below fails against the pre-fix code. That is the point: a
 * regression test that passes on the old code tests a belief, not a bug.
 */

let alerts: typeof import("./error-alerts");
let queue: typeof import("@/lib/analytics/recompute-queue");
let getClient: typeof import("@/db").getClient;

const DAY = 86_400_000;

/** Seed metrics rows whose last rebuild was `agoMs` ago. */
async function seedMetrics(agoMs: number, n = 3): Promise<void> {
  const at = new Date(Date.now() - agoMs).toISOString();
  for (let i = 0; i < n; i++) {
    await getClient().query(
      `INSERT INTO customer_metrics (customer_key, source, computed_at) VALUES ($1, 'woo', $2::timestamptz)
         ON CONFLICT (customer_key) DO UPDATE SET computed_at = EXCLUDED.computed_at`,
      [`freshness${i}@example.com`, at],
    );
  }
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  alerts = await import("./error-alerts");
  queue = await import("@/lib/analytics/recompute-queue");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // No admin users on purpose: activeAdminIds() returns empty, so the notify
  // fan-out is skipped and these tests exercise the DECISION, which is the part
  // that was broken. Whether the bell works is a different test's job.
});

test("REGRESSION: a week-old rebuild with no queue row is STALE", async () => {
  // The exact production state on 2026-08-07: metrics seven days old, and no
  // `sync_state` row for 'recompute' anywhere.
  await seedMetrics(7 * DAY);
  const { rows } = await getClient().query(`SELECT * FROM sync_state WHERE entity = 'recompute'`);
  assert.equal(rows.length, 0, "precondition: no recompute row, exactly as production had it");

  const r = await alerts.checkDataFreshness();
  assert.equal(r.stale, true, "seven days without a rebuild must be stale");
  assert.ok(r.sinceRebuildMs > 6 * DAY, `expected ~7 days, got ${r.sinceRebuildMs}ms`);

  // And this is precisely why the old code said nothing: the signal it used
  // reads zero in this state. Kept as an executable record of the bug.
  assert.equal(queue.pendingAgeMs(await queue.getRecomputeState()), 0, "the OLD signal reported perfectly fresh");
});

test("an empty metrics table is the most broken state, so it must be stale", async () => {
  // The previous signal scored this as perfect health. A metrics table with
  // nothing in it means the destructive half of a rebuild ran and the rebuilding
  // half did not — every customer has vanished from the CRM.
  const r = await alerts.checkDataFreshness();
  assert.equal(r.stale, true);
  assert.equal(r.sinceRebuildMs, Number.POSITIVE_INFINITY, "no rebuild ever recorded = infinitely stale, never fresh");
});

test("a rebuild from an hour ago is fresh, and does not cry wolf", async () => {
  // The other half of the contract. A watchdog that always fires is as useless
  // as one that never does — it just fails in the direction that gets muted.
  await seedMetrics(3_600_000);
  const r = await alerts.checkDataFreshness();
  assert.equal(r.stale, false);
  assert.ok(r.sinceRebuildMs < 2 * 3_600_000);
});

test("the boundary is the missed-night threshold, not an arbitrary number", async () => {
  // 26h = the 02:00 daily cadence plus two hours of grace. Just inside is fine;
  // just outside means a night was missed and nobody was told.
  await seedMetrics(queue.MAX_RECOMPUTE_GAP_MS - 3_600_000);
  assert.equal((await alerts.checkDataFreshness()).stale, false, "25h — one slow night, not yet an alarm");

  await seedMetrics(queue.MAX_RECOMPUTE_GAP_MS + 3_600_000);
  assert.equal((await alerts.checkDataFreshness()).stale, true, "27h — a night was missed");
});

test("derivedDataAgeMs measures the rows, not a marker about the rows", async () => {
  assert.equal(await queue.derivedDataAgeMs(), Number.POSITIVE_INFINITY, "empty table");

  await seedMetrics(2 * DAY);
  const age = await queue.derivedDataAgeMs();
  assert.ok(age > 1.9 * DAY && age < 2.1 * DAY, `expected ~2 days, got ${age}ms`);

  // It takes the NEWEST rebuild: a partial recompute that refreshed some rows
  // means the data is that fresh, even though older rows remain.
  await seedMetrics(60_000, 1);
  assert.ok((await queue.derivedDataAgeMs()) < 5 * 60_000, "newest computed_at wins");
});

test("a queued-work backlog still raises the alarm on its own", async () => {
  // The original signal is kept, not replaced — it answers a tighter question
  // (30 minutes) that the daily one can't. Both must be able to fire alone.
  await seedMetrics(60_000);
  await getClient().query(
    `INSERT INTO sync_state (entity, last_modified, last_marked_at) VALUES ('recompute', now() - interval '90 minutes', now())`,
  );
  const r = await alerts.checkDataFreshness();
  assert.equal(r.stale, true, "work queued 90 minutes ago and not done");
  assert.ok(r.behindMs > 60 * 60_000);
  assert.ok(r.sinceRebuildMs < 5 * 60_000, "…even though the rebuild itself is recent");
});
