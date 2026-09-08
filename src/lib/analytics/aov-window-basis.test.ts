import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Deep sweep 2026-08-01: the AOV distribution chart computed two different
 * numbers for the same customer depending on whether a date range was picked.
 *
 * All-time it reads `customer_metrics.aov`, which nets ex-VAT partial refunds
 * (recompute.ts). Windowed it summed `woo_order_items.total` GROSS. So a
 * customer with a £400 order and a £96 ex-VAT refund binned at 304 with no
 * range and at 400 the moment you selected one covering that order — a 32% jump
 * with no data change, dragging every bin bound with it. "Top customers", on
 * the same page and the same window, already netted refunds, so the two panels
 * contradicted each other about the same person.
 *
 * The windowed branch also keyed on raw `email_normalized`, so a merged
 * customer counted as two — halving their AOV and inventing a low-bin entry.
 *
 * The real assertion here is the INVARIANT, not a magic number: the two branches
 * of one chart must agree. Both are computed from the same seeded orders and
 * compared, so a future change to either basis fails this rather than silently
 * re-opening the gap.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let deepdive: typeof import("./deepdive");
let recompute: typeof import("./recompute");

const ONLY = "2026-01-01T00:00:00Z";

async function seed() {
  // ONE customer, TWO identities merged into one, and a partial refund:
  // - order 1 (winner@x.com): £400 ex-VAT line items, £120 inc-VAT refunded.
  //   total 500 / tax 100 → refund_exvat = 120 × (400/500) = 96 → net 304.
  // - order 2 (dupe@x.com, merged into winner): £200 ex-VAT, no refund.
  // Correct AOV = (304 + 200) / 2 = 252. On the raw key it would be two
  // customers at 304 and 200; gross it would be (400 + 200) / 2 = 300.
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, email, customer_id)
     VALUES (1, 'winner@x.com', 'completed', $1, 500, 100, 120, 'winner@x.com', 1)`,
    [ONLY],
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (1, 1, 400)`);
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, email, customer_id)
     VALUES (2, 'dupe@x.com', 'completed', $1, 240, 40, NULL, 'dupe@x.com', 2)`,
    [ONLY],
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (2, 2, 200)`);
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('dupe@x.com', 'winner@x.com')`);
}

before(async () => {
  ({ pg } = await installTestDb());
  deepdive = await import("./deepdive");
  recompute = await import("./recompute");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await seed();
  // Build customer_metrics the real way, so the all-time branch reads exactly
  // what production would give it.
  await pg.query(recompute.baseMetricsSql(`'completed','processing'`));
});

/** The single AOV value behind a one-customer histogram. */
async function soleAov(rows: { label: string; count: number }[]): Promise<string> {
  const nonEmpty = rows.filter((r) => r.count > 0);
  assert.equal(nonEmpty.length, 1, `expected one populated bin, got ${JSON.stringify(nonEmpty)}`);
  return nonEmpty[0]!.label;
}

test("the windowed AOV histogram nets refunds, like the all-time one", async () => {
  const [{ aov }] = (
    await pg.query<{ aov: string }>(`SELECT aov::text FROM customer_metrics WHERE customer_key = 'winner@x.com'`)
  ).rows;
  assert.equal(Number(aov), 252, "sanity: customer_metrics itself nets the refund and folds the merge");

  const allTime = await deepdive.aovHistogram();
  const windowed = await deepdive.aovHistogram({ from: "2025-12-01", to: "2026-02-01" });

  assert.deepEqual(
    await soleAov(windowed),
    await soleAov(allTime),
    "the same chart must not report two different bases depending on whether a date range is set",
  );
});

test("the windowed branch folds merged identities into one customer", async () => {
  const windowed = await deepdive.aovHistogram({ from: "2025-12-01", to: "2026-02-01" });
  const populated = windowed.filter((r) => r.count > 0);
  assert.equal(populated.length, 1, "a merged customer is ONE customer, not two");
  assert.equal(populated[0]!.count, 1);
});

test("a window that excludes the orders is empty, not wrong", async () => {
  const outside = await deepdive.aovHistogram({ from: "2024-01-01", to: "2024-02-01" });
  assert.equal(
    outside.reduce((a, r) => a + r.count, 0),
    0,
  );
});
