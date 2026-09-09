import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Integration tests for the analytics SQL in deepdive.ts, run against the shared
 * real-migration PGlite fixture injected as the app DB (getClient reads
 * globalThis.__rovekiDb lazily). The session is pinned to UTC to match prod
 * (Neon) — dev PGlite otherwise uses the machine's local tz and would hide
 * timezone bugs. Covers the SQL-side histograms (bounded output) and the
 * acquisition month-bucketing + null-email guard.
 *
 * NOTE (drift vs the old hand-DDL): woo_orders / woo_order_items id columns are
 * plain integer primary keys in the real schema (not the `serial` the old
 * hand-DDL used), so the seed supplies explicit ids that the order-item FKs
 * reference.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let deepdive: typeof import("./deepdive");

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  deepdive = await import("./deepdive");
});

beforeEach(async () => {
  await resetTestDb();

  // Three paid orders for a@a (gaps 10, 20 days), two for b@b (gap 5), and one
  // guest/null-email order that must NOT become a phantom acquisition. Explicit
  // ids because the real id columns are plain integer PKs (no serial default).
  await pg.query(`INSERT INTO woo_orders (id, status, date_created, total, email_normalized) VALUES
    (1, 'completed', now() - interval '40 days', 100, 'a@a'),
    (2, 'completed', now() - interval '30 days',  50, 'a@a'),
    (3, 'completed', now() - interval '10 days',  70, 'a@a'),
    (4, 'completed', now() - interval '25 days',  40, 'b@b'),
    (5, 'completed', now() - interval '20 days',  60, 'b@b'),
    (6, 'completed', now() - interval '15 days',  30, NULL)`);
  await pg.query(`INSERT INTO woo_order_items (id, order_id, product_id, total, quantity) VALUES
    (1, 1, 7, 90, 1), (2, 2, 7, 45, 1), (3, 3, 7, 65, 1), (4, 4, 7, 38, 1), (5, 5, 7, 55, 1)`);
  await pg.query(`INSERT INTO customer_metrics (customer_key, aov, email) VALUES
    ('a@a', 10, 'a@a'), ('b@b', 30, 'b@b'), ('c@c', 50, 'c@c')`);
});

after(teardownTestDb);

test("cadenceHistogram bins every gap in SQL, ≤8 bounded bins", async () => {
  const bins = await deepdive.cadenceHistogram();
  assert.ok(bins.length >= 1 && bins.length <= 8, "returns 1..8 bins");
  const total = bins.reduce((s, b) => s + b.count, 0);
  assert.equal(total, 3, "counts all three inter-order gaps (10, 20, 5)");
});

test("aovHistogram (no window) bins customer_metrics AOV in SQL", async () => {
  const bins = await deepdive.aovHistogram();
  const total = bins.reduce((s, b) => s + b.count, 0);
  assert.equal(total, 3, "counts all three positive AOVs (10, 30, 50)");
});

test("aovHistogram (windowed) runs the nested-subquery path", async () => {
  const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const from = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const bins = await deepdive.aovHistogram({ from, to });
  const total = bins.reduce((s, b) => s + b.count, 0);
  assert.equal(total, 2, "two customers with in-window spend (a@a, b@b)");
});

test("acquisitionByMonth excludes null-email orders (no phantom customer)", async () => {
  const rows = await deepdive.acquisitionByMonth();
  const total = rows.reduce((s, r) => s + r.y, 0);
  assert.equal(total, 2, "exactly two real acquired customers, the null-email order dropped");
});

/**
 * The top-customers leaderboard sorted by `total_spent::numeric DESC NULLS LAST`
 * and so sorted the whole customer table on every /analytics load: the redundant
 * cast survives as a function call that no plain column index can match, and
 * `NULLS LAST` cannot be answered by reading the existing ascending btree
 * backwards (backwards yields DESC NULLS FIRST).
 *
 * Both were dropped. Dropping `NULLS LAST` is only safe because total_spent is
 * NOT NULL — which is why that invariant is pinned below rather than assumed.
 */
test("topCustomers ranks by spend, highest first", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name, last_name, total_spent, paid_orders_count) VALUES
    ('mid@x.com',  'mid@x.com',  'Mid',  'Range', 500, 5),
    ('top@x.com',  'top@x.com',  'Top',  'Spend', 900, 9),
    ('low@x.com',  'low@x.com',  'Low',  'Spend',   0, 0)`);
  // The shared fixture seeds its own customers, all at the default 0 spend, so
  // assert the ranked head rather than the whole list. topCustomers has NO
  // tiebreak on purpose — adding one would demote the plain index scan this
  // change exists to get — so the tail order among equal spends is undefined.
  const rows = await deepdive.topCustomers(3);
  assert.deepEqual(
    rows.map((r) => r.customer),
    ["Top Spend", "Mid Range", "Low Spend"],
  );
  assert.equal(rows[0].spend, 900);
  const all = await deepdive.topCustomers(50);
  const spends = all.map((r) => Number(r.spend));
  assert.deepEqual(spends, [...spends].sort((a, b) => b - a), "spend must be non-increasing");
});

test("customer_metrics.total_spent is NOT NULL and defaults to 0", async () => {
  // This is the invariant that makes `ORDER BY total_spent DESC` (no NULLS
  // LAST) equivalent to the old ordering. If the column is ever made nullable,
  // the leaderboard would silently start with the NULLs at the top — so fail
  // here instead, loudly.
  await pg.query(`INSERT INTO customer_metrics (customer_key) VALUES ('bare@x.com')`);
  const { rows } = await pg.query<{ total_spent: string }>(
    `SELECT total_spent FROM customer_metrics WHERE customer_key = 'bare@x.com'`,
  );
  assert.equal(Number(rows[0].total_spent), 0);
  const { rows: cols } = await pg.query<{ is_nullable: string }>(
    `SELECT is_nullable FROM information_schema.columns
      WHERE table_name = 'customer_metrics' AND column_name = 'total_spent'`,
  );
  assert.equal(cols[0].is_nullable, "NO", "total_spent must stay NOT NULL for the leaderboard ordering to be safe");
});
