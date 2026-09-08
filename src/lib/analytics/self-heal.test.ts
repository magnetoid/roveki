import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * SELF-HEAL: the 5-minute tick rebuilds figures nobody asked it to rebuild.
 *
 * The catch-up recompute already existed, and it was blind to the outage for a
 * precise reason. It fires on INTENT — some write marks "derived data is now
 * behind", and the tick claims that marker. Through the seven-day freeze nothing
 * ever marked intent: orders synced into the mirror perfectly well, the recompute
 * step was simply never reached, so no code path ran that would have marked
 * anything. `claimRecomputeIfDue` had nothing to claim and returned null on every
 * tick for seven days.
 *
 * Which left the 02:00 cron as the sole route back to fresh data — the very job
 * that had stopped. A fault at 02:05 cost a full day; a fault that recurred cost
 * a week.
 *
 * So the second trigger is the age of the DATA. Nothing has to remember to write
 * it: the rows carry their own rebuild timestamp, and a timestamp older than a
 * missed night is sufficient reason to rebuild. Recovery drops from ≤24h to ~5
 * minutes.
 *
 * This repairs the symptom. The heartbeat watchdog still reports the broken job —
 * a pipeline quietly re-repaired every five minutes with nobody told its nightly
 * driver had died would just be a slower version of the same silence.
 */

let queue: typeof import("./recompute-queue");
let getClient: typeof import("@/db").getClient;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function seedMetrics(agoMs: number): Promise<void> {
  await getClient().query(
    `INSERT INTO customer_metrics (customer_key, source, computed_at) VALUES ('heal@example.com', 'woo', $1::timestamptz)
       ON CONFLICT (customer_key) DO UPDATE SET computed_at = EXCLUDED.computed_at`,
    [new Date(Date.now() - agoMs).toISOString()],
  );
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  queue = await import("./recompute-queue");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("THE OUTAGE: week-old figures with nothing queued now trigger a rebuild", async () => {
  // The exact production state on 2026-08-07: metrics seven days old, and no
  // `sync_state` row for 'recompute' anywhere, so nothing to claim.
  await seedMetrics(7 * DAY);
  assert.equal(await queue.claimRecomputeIfDue(), null, "the OLD trigger had nothing to fire on");

  const claim = await queue.claimSelfHealIfOverdue();
  assert.ok(claim instanceof Date, "the new one fires on the age of the data itself");
});

test("fresh figures are left alone — a repair that always runs is not a repair", async () => {
  await seedMetrics(2 * HOUR);
  assert.equal(await queue.claimSelfHealIfOverdue(), null);
});

test("the trigger point is the same missed-night threshold the alarm uses", async () => {
  // If the repair and the alarm disagreed, one of them would be lying on every
  // tick in the gap between them.
  await seedMetrics(queue.MAX_RECOMPUTE_GAP_MS - HOUR);
  assert.equal(await queue.claimSelfHealIfOverdue(), null, "25h — one slow night, not yet a repair");

  await seedMetrics(queue.MAX_RECOMPUTE_GAP_MS + HOUR);
  assert.ok(await queue.claimSelfHealIfOverdue(), "27h — a night was missed, so rebuild");
});

test("an empty metrics table triggers a rebuild, then backs off instead of spinning", async () => {
  // derivedDataAgeMs is Infinity here and STAYS Infinity however many times the
  // rebuild succeeds, because a store with no customers has nothing to stamp. A
  // repair keyed purely on data age would rebuild an empty database every five
  // minutes forever, so the debounce is load-bearing rather than decorative.
  assert.ok(await queue.claimSelfHealIfOverdue(), "an empty table is the most broken state — rebuild it");

  await queue.markRecomputeSucceeded(new Date());
  assert.equal(await queue.claimSelfHealIfOverdue(), null, "…but not again immediately");

  // …and it does come back, rather than latching off forever.
  await getClient().query(
    `UPDATE sync_state SET last_synced_at = now() - make_interval(secs => $1) WHERE entity = 'recompute'`,
    [(queue.SELF_HEAL_MIN_INTERVAL_MS + 60_000) / 1000],
  );
  assert.ok(await queue.claimSelfHealIfOverdue(), "after the interval it tries again");
});

test("the debounce is far tighter than the wait it replaces", () => {
  // The whole point is faster recovery. A back-off anywhere near a day would
  // reintroduce the delay this exists to remove.
  assert.ok(queue.SELF_HEAL_MIN_INTERVAL_MS < queue.MAX_RECOMPUTE_GAP_MS / 8, "must be much shorter than a missed night");
  assert.ok(queue.SELF_HEAL_MIN_INTERVAL_MS >= 5 * 60_000, "…but longer than the tick, or every tick rebuilds");
});

test("queued work still wins — self-heal is the second trigger, not a replacement", async () => {
  // The original signal answers a tighter question (30 minutes) that the data-age
  // one would wait a day to notice. Both must keep working independently.
  await seedMetrics(60_000);
  await getClient().query(
    `INSERT INTO sync_state (entity, last_modified, last_marked_at) VALUES ('recompute', now() - interval '90 minutes', now())`,
  );
  assert.ok(await queue.claimRecomputeIfDue(), "pending work claims normally");
  assert.equal(await queue.claimSelfHealIfOverdue(), null, "and the figures themselves are current, so no self-heal");
});
