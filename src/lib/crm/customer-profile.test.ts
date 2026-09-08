import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Characterization of the Customer 360.
 *
 * Written to make a PERFORMANCE refactor safe, not to describe new behaviour.
 * getCustomerProfile issues fifteen queries and every one of them only ever
 * filters on the customer key — yet they were awaited in seven sequential waves,
 * so the page paid seven network round-trips it did not need. A contact with two
 * orders cost the same as one with two hundred, which is the signature of a
 * latency-bound page rather than a data-bound one.
 *
 * Restructuring that means moving code that computes money — per-order margin,
 * ex-VAT refund deduction, cost coverage — around inside a 300-line function
 * with no test coverage at all. So these pin the arithmetic first. Every number
 * below is hand-computed from the fixture, not copied from a run.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let profile: typeof import("./customer-profile");

const KEY = "clinic@x.com";

before(async () => {
  ({ pg } = await installTestDb());
  profile = await import("./customer-profile");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, first_name, last_name, total_spent, orders_count, paid_orders_count, r_score, f_score, m_score)
     VALUES ($1, $1, 'Ada', 'Byron', 300, 2, 2, 5, 5, 5)`,
    [KEY],
  );
  await pg.query(`INSERT INTO customer_contact (customer_key, phone, company) VALUES ($1, '07700900123', 'Byron Clinic')`, [KEY]);
  await pg.query(`INSERT INTO woo_products (id, name, brand) VALUES (10, 'Serum', 'Acme'), (11, 'Cream', 'Acme')`);
  // Serum costs 4.00/unit; Cream has NO cost on file — that gap is what
  // `coverage` measures and what keeps it out of the profit figures.
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (10, 4.00)`);

  // Two paid orders. Order 1 has a partial refund; VAT is 20% of the ex-VAT base.
  //   #1 total 120.00 inc, tax 20.00  -> ex-VAT 100.00, refunded 60.00 inc
  //   #2 total  60.00 inc, tax 10.00  -> ex-VAT  50.00, no refund
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, total_tax, refunded_total, shipping_total, discount_total, email_normalized, date_created)
     VALUES (1, 'completed', 120.00, 20.00, 60.00, 5.00, 0, $1, now() - interval '10 days'),
            (2, 'completed',  60.00, 10.00,  NULL, 3.00, 0, $1, now() - interval '2 days')`,
    [KEY],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (100, 1, 10, 'Serum', 5, 80.00),
            (101, 1, 11, 'Cream', 1, 20.00),
            (102, 2, 10, 'Serum', 2, 50.00)`,
  );
  await pg.query(
    `INSERT INTO customer_product_stats (customer_key, product_id, product_name, times_purchased, total_qty, total_spent)
     VALUES ($1, 10, 'Serum', 2, 7, 130.00), ($1, 11, 'Cream', 1, 1, 20.00)`,
    [KEY],
  );
});

test("an unknown contact is null, and costs nothing to find out", async () => {
  assert.equal(await profile.getCustomerProfile("nobody@x.com"), null);
});

test("orders come back newest first, with their line items attached", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  assert.equal(p.orders.length, 2);
  assert.deepEqual(p.orders.map((o) => o.id), [2, 1], "newest first");
  assert.equal(p.orders[1].items.length, 2, "order #1 has both lines");
});

test("per-order margin counts only the lines that have a cost", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  const first = p.orders.find((o) => o.id === 1)!;
  // Only the Serum line is costed: revenue 80.00, cost 5 x 4.00 = 20.00.
  // The Cream line (20.00, no cost) is excluded from BOTH sides — including it
  // in revenue alone would invent margin out of a missing cost.
  assert.equal(first.grossProfit, 60);
  assert.equal(Math.round(first.marginPct!), 75);
});

test("profitability nets refunds per line, on BOTH revenue and cost", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  const f = p.profitability!;

  // This used to sum RAW line totals for revenue (130) and charge cost on the
  // FULL quantity (7 x 4 = 28), then subtract the whole ex-VAT refund again
  // (102 - 50 = 52). Three figures, three errors: revenue still contained the
  // refund it was about to be charged for, cost was levied on units that came
  // back, and the deduction double-counted what the revenue already included.
  //
  //   order 1  refund 60.00 inc-VAT on 120.00 inc / 100.00 ex  ->  50.00 ex-VAT
  //            lines 80.00 (Serum, costed) + 20.00 (Cream, uncosted) = 100.00
  //            Serum absorbs 80/100  ->  revenue 40.00, units 5 x 0.8 = 2.5
  //   order 2  no refund             ->  revenue 50.00, units 2
  //   revenueCovered  40 + 50               =  90.00
  //   cost            (2.5 + 2) x 4.00      =  18.00
  //   grossProfit     90 - 18               =  72.00   (= netProfit)
  assert.equal(f.revenueCovered, 90);
  assert.equal(f.grossProfit, 72);
  assert.equal(f.netProfit, 72, "the refund is netted per line; it is not subtracted a second time");

  // And the figure the panel below reports for the same money must match.
  assert.equal(p.productMargins[0].grossProfit, f.netProfit, "the card and the panel cannot disagree");

  assert.equal(f.refundsTotal, 60, "the DISPLAYED refund stays inc-VAT");
  assert.equal(f.refundsExVat, 50);
  assert.equal(f.shippingCollected, 8, "5.00 + 3.00, revenue not cost");
  // 2 of 3 lines carry a cost.
  assert.ok(Math.abs(f.coverage - 2 / 3) < 1e-9);
});

test("product margins rank by gross profit and skip uncosted products", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  assert.deepEqual(p.productMargins.map((m) => m.productId), [10], "Cream has no cost, so no margin");

  // NET of refunds as of v0.5.257 — this test previously pinned the gross 130,
  // which is what made the panel disagree with the Products table above it on
  // the same page. The refund is shared across the order's lines in proportion,
  // and the cost follows the same share, so the two sides stay comparable.
  //
  //   order 1  refund 60.00 inc-VAT on 120.00 inc / 100.00 ex  ->  50.00 ex-VAT
  //            lines 80.00 (Serum) + 20.00 (Cream) = 100.00
  //            Serum absorbs 80/100 of it  ->  80 - 40 = 40.00, and 5 x 80/100 = 2.5 units
  //   order 2  no refund                   ->  50.00, 2 units
  //   revenue      40 + 50            = 90.00
  //   costed units 2.5 + 2            = 4.5
  //   grossProfit  90 - (4.5 x 4.00)  = 72.00
  //
  // revenueCovered in the profitability test above is the SAME 90, and its
  // grossProfit the same 72. It used to be 130/102/52 on an "order-level basis",
  // justified here as "two different correct answers" — they were not. Both
  // describe this customer's costed lines net of refunds, so a user reading the
  // card and the panel beneath it now sees one number, not two.
  assert.equal(p.productMargins[0].revenue, 90);
  assert.equal(p.productMargins[0].grossProfit, 72);
  assert.equal(p.productMargins[0].marginPct, 80);
});

test("lastQty is the quantity on the most RECENT order of that product", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  const serum = p.products.find((x) => x.productId === 10)!;
  // Bought 5 ten days ago and 2 two days ago — the reorder prompt needs the
  // latest quantity, not the largest or the total.
  assert.equal(Number(serum.lastQty), 2);
  assert.equal(Number(serum.totalQty), 7);
});

test("contact details and brand rollup come through", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  assert.equal(p.contact?.company, "Byron Clinic");
  assert.equal(p.brands.length, 1);
  assert.equal(p.brands[0].brand, "Acme");
  assert.equal(Number(p.brands[0].units), 8);
});

test("a health score is produced and bounded", async () => {
  const p = (await profile.getCustomerProfile(KEY))!;
  assert.ok(p.health.score >= 0 && p.health.score <= 100);
  assert.ok(typeof p.health.status === "string" && p.health.status.length > 0);
});
