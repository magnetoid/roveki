import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * MARGIN AND THE REVENUE PRINTED NEXT TO IT MUST BE THE SAME ARITHMETIC.
 *
 * v0.5.245 made product revenue NET of refunds and left `units_sold` GROSS, so
 * the margin expression subtracted a full-price cost of goods from a
 * refund-reduced revenue. Every product with a refund against it read as less
 * profitable than it was — and a reader checking the panel by hand got a
 * different answer from the one on screen, which is the sort of thing that makes
 * people stop trusting the page.
 *
 * The same panel also disagreed with ITSELF: the all-time view read the net
 * rollup while the windowed view re-derived everything from raw line items, so
 * setting a date range that contained the whole history changed the number.
 *
 * Seed (the sweep's own repro): one completed order, 100 units, £1,000 of lines,
 * £400 refunded, cost £6/unit.
 *   net revenue   1000 - 400            = £600
 *   net units     100 * (600/1000)      = 60
 *   margin        (600 - 6*60) / 600    = 40%     <- correct
 *   old margin    (600 - 6*100) / 600   = 0%      <- what it showed
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let deepdive: typeof import("./deepdive");
let recompute: typeof import("./recompute");

before(async () => {
  ({ pg } = await installTestDb());
  deepdive = await import("./deepdive");
  recompute = await import("./recompute");
});
after(teardownTestDb);
beforeEach(resetTestDb);

async function seed() {
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (1, 'completed', 1000, 400, 0, '2026-03-01T12:00:00Z', 'ada@example.com')`,
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (10, 1, 7, 'Widget', 100, 1000)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (7, 'Widget', 'publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (7, 6)`);
}

test("ALL-TIME: margin is computed from bases that match", async () => {
  await seed();
  await recompute.runRecompute();
  const [row] = await deepdive.productLeaderboard(10);
  assert.equal(Math.round(Number(row.revenue)), 600, "revenue is net of the refund");
  assert.equal(Number(row.units), 100, "units still show what actually shipped");
  assert.equal(Number(row.margin), 40, "margin uses the refund-adjusted unit count, not the gross one");
});

test("WINDOWED: the same order gives the same answer as all-time", async () => {
  // The window covers the whole history, so nothing about the data changed —
  // only which query ran. They returned £1,000 and £600 for the same product.
  await seed();
  await recompute.runRecompute();
  const [allTime] = await deepdive.productLeaderboard(10);
  const [windowed] = await deepdive.productLeaderboard(10, { from: "2026-01-01", to: "2026-12-31" });
  assert.equal(
    Math.round(Number(windowed.revenue)),
    Math.round(Number(allTime.revenue)),
    "a date range covering everything must not change the revenue",
  );
  assert.equal(Math.round(Number(windowed.revenue)), 600, "…and both are net");
  assert.equal(Number(windowed.margin), Number(allTime.margin), "…nor the margin");
});

test("an order with NO refund is unaffected — net units equal gross units", async () => {
  // The other half of the contract. If the proration were wrong in the ordinary
  // case it would quietly move every product's margin in a shop that has never
  // refunded anything.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (2, 'completed', 1000, 0, 0, '2026-03-01T12:00:00Z', 'bob@example.com')`,
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (20, 2, 8, 'Gadget', 100, 1000)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (8, 'Gadget', 'publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (8, 6)`);
  await recompute.runRecompute();

  const [row] = await deepdive.productLeaderboard(10);
  assert.equal(Math.round(Number(row.revenue)), 1000);
  assert.equal(Number(row.units), 100);
  assert.equal(Number(row.margin), 40, "(1000 - 6*100)/1000");
  const { rows } = await pg.query<{ net_units: string }>(`SELECT net_units FROM product_replenishment WHERE product_id = 8`);
  assert.equal(Math.round(Number(rows[0].net_units)), 100, "no refund, so net units are gross units");
});
