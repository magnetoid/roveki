import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE AUDIT PANEL, RUN AGAINST THE INCIDENT IT EXISTS TO CATCH.
 *
 * runRecompute destroys before it rebuilds — DELETE customer_metrics, TRUNCATE
 * the five derived tables, then refill — on a driver with no transactions. A
 * throw anywhere in that chain is swallowed, and what survives is: no buyers,
 * and five empty tables.
 *
 * Eight of the fifteen checks reported PASS on that. `count(*) WHERE <broken>`
 * returns 0 on a healthy database and 0 on an empty one, and telling those two
 * apart is the entire job. So an admin whose 110k-order customer base had just
 * been wiped opened Settings -> Data integrity and read "9 passed, 6 failed" —
 * which reads as a few reconciliation numbers drifting, not as the data being
 * gone.
 *
 * Two of them could not fail on ANY database that has ever existed:
 * `times_purchased > orders_count` and the cohort-size sum are GROUP BY
 * identities over the same source rows.
 *
 * These tests EXECUTE the checks against a seeded database in both states.
 * Reading them is how the gap survived: the route is admin-gated and guardRole
 * needs a request scope, so nothing could run them, and every attempt to reason
 * about which ones could fail got the count wrong. runIntegrityChecks was split
 * out of the route for exactly this.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let integrity: typeof import("./integrity-checks");
let recompute: typeof import("./recompute");

before(async () => {
  ({ pg } = await installTestDb());
  integrity = await import("./integrity-checks");
  recompute = await import("./recompute");
});
after(teardownTestDb);
beforeEach(resetTestDb);

type Check = import("./integrity-checks").IntegrityCheck;

/** The checks themselves. The route is a thin admin gate over exactly this. */
async function runChecks(): Promise<Check[]> {
  const checks = await integrity.runIntegrityChecks();
  assert.ok(checks.length >= 14, `expected the full panel, got ${checks.length} checks`);
  return checks;
}

/** Two buyers with orders, fully recomputed — the healthy baseline. */
async function seedHealthy() {
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, total_tax, date_created, email_normalized) VALUES
       (1, 'completed', 100, 0, now() - interval '400 days', 'ada@example.com'),
       (2, 'completed', 100, 0, now() - interval '200 days', 'ada@example.com'),
       (3, 'completed', 100, 0, now() - interval '10 days',  'ada@example.com'),
       (4, 'completed', 100, 0, now() - interval '20 days',  'bob@example.com')`,
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total) VALUES
       (10, 1, 7, 'Widget', 1, 100), (11, 2, 7, 'Widget', 1, 100),
       (12, 3, 7, 'Widget', 1, 100), (13, 4, 7, 'Widget', 1, 100)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (7, 'Widget', 'publish')`);
  await recompute.runRecompute();
}

test("the panel is not simply red on healthy data", async () => {
  // The other direction, first. A floor that fires on a working store would be
  // the disease this panel already caught twice — a standing alarm that hides
  // the real one. Any check failing here must be a fixture gap, not a floor.
  await seedHealthy();
  const checks = await runChecks();
  const failed = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${JSON.stringify(c.detail)}`);
  assert.deepEqual(
    failed.filter((f) => !/RFM recency quintiles|segment counts/.test(f)),
    [],
    // RFM quintiles need hundreds of customers to balance, and segments need a
    // materialize — both out of scope for a fixture this size, and both already
    // covered by their own tests.
    `checks that go red on a healthy store:\n  ${failed.join("\n  ")}`,
  );
});

test("THE INCIDENT: a rebuild that died after the TRUNCATE is not reported as healthy", async () => {
  await seedHealthy();
  // Exactly what survives a throw between the destroy and the refill.
  await pg.query(`DELETE FROM customer_metrics`);
  await pg.query(
    `TRUNCATE customer_product_stats, product_replenishment, category_replenishment, cohort_retention, product_affinity`,
  );

  const checks = await runChecks();
  const passed = checks.filter((c) => c.ok).map((c) => c.name);

  // Not "some checks fail" — the specific eight that used to pass on this.
  const MUST_FAIL = [
    "AOV = spend / orders (violations)",
    "no negative recency",
    "predicted next order = last + median (violations)",
    "reorder_status consistent with days_until_due",
    "frequency band matches order count",
    "lifecycle stage matches recency thresholds",
    "per-product purchases ≤ customer's orders (dedup)",
    "cohort sizes sum to customers + repeats monotonic",
  ];
  for (const name of MUST_FAIL) {
    assert.ok(
      checks.some((c) => c.name === name),
      `check "${name}" has been renamed or removed — re-point this test`,
    );
  }
  assert.deepEqual(
    MUST_FAIL.filter((n) => passed.includes(n)),
    [],
    `these still report PASS on an emptied database:\n  ${passed.join("\n  ")}`,
  );
});

test("orphaned product stats are caught — the residue a partial rebuild leaves", async () => {
  // The dedup check used an INNER join, which dropped exactly these rows: stats
  // for a customer_key with no metrics row. So the one state it could usefully
  // detect was the one it filtered away before counting.
  await seedHealthy();
  await pg.query(
    `INSERT INTO customer_product_stats (customer_key, product_id, product_name, times_purchased, total_qty, total_spent)
     VALUES ('ghost@example.com', 7, 'Widget', 1, 1, 100)`,
  );

  const dedup = (await runChecks()).find((c) => c.name === "per-product purchases ≤ customer's orders (dedup)");
  assert.equal(dedup?.ok, false, "a product stat for a customer who no longer exists must be a failure");
  assert.equal((dedup?.detail as { orphans: number }).orphans, 1);
});

/**
 * CHECK #14 HAD BOTH FAILURE MODES AT ONCE.
 *
 * It named three segment slugs by hand and compared each cached count with its
 * materialised rows. Delete one of those segments — any sales seat can, from
 * /segments — and its subquery returns NULL against a sibling count of 0. NULL
 * is not 0, so the panel reads FAIL for ever on a healthy store, and the real
 * fault it exists to catch becomes indistinguishable from the standing alarm.
 * That is precisely what retired checks #1, #3 and #12 in this same file.
 *
 * And the other way: materialise nothing at all, and every pair is 0 === 0, so
 * "segmentation has never run" reported GREEN.
 */
const seg14 = (checks: Check[]) => checks.find((c) => c.name.startsWith("segment counts match"))!;

test("#14 is GREEN when a segment's cached count matches its rows", async () => {
  await seedHealthy();
  await pg.query(
    `INSERT INTO segments (id, name, slug, criteria, member_count) VALUES
       (1, 'Ones', 'freq-one-time', '{"match":"all","conditions":[]}', 1)`,
  );
  await pg.query(`INSERT INTO segment_members (segment_id, customer_key) VALUES (1, 'bob@example.com')`);
  assert.equal(seg14(await runChecks()).ok, true);
});

test("#14 does NOT go permanently red just because a segment was deleted", async () => {
  await seedHealthy();
  // A store where the admin removed the built-in segments and made their own.
  await pg.query(
    `INSERT INTO segments (id, name, slug, criteria, member_count) VALUES
       (2, 'My list', 'my-own-list', '{"match":"all","conditions":[]}', 1)`,
  );
  await pg.query(`INSERT INTO segment_members (segment_id, customer_key) VALUES (2, 'ada@example.com')`);
  assert.equal(
    seg14(await runChecks()).ok,
    true,
    "no hardcoded slug exists any more, so a healthy store with different segments is healthy",
  );
});

test("#14 CATCHES a cached count that disagrees with the rows", async () => {
  await seedHealthy();
  await pg.query(
    `INSERT INTO segments (id, name, slug, criteria, member_count) VALUES
       (3, 'Wrong', 'wrong', '{"match":"all","conditions":[]}', 99)`,
  );
  await pg.query(`INSERT INTO segment_members (segment_id, customer_key) VALUES (3, 'ada@example.com')`);
  assert.equal(seg14(await runChecks()).ok, false, "99 cached against 1 materialised row is the fault it guards");
});

test("#14 is RED when segmentation has never run — absence is not health", async () => {
  await seedHealthy();
  await pg.query(
    `INSERT INTO segments (id, name, slug, criteria, member_count) VALUES
       (4, 'Empty', 'empty', '{"match":"all","conditions":[]}', 0)`,
  );
  assert.equal(
    seg14(await runChecks()).ok,
    false,
    "0 === 0 across every segment used to pass; a store with segments and no members is broken, not healthy",
  );
});
