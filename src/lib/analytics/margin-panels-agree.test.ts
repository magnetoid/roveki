import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE SAME PRODUCT MUST NOT HAVE TWO MARGINS.
 *
 * v0.5.254 fixed margin on Deep Dive — net revenue over net units — and left
 * the identical expression wrong one page over. Product 360 divided the same
 * net revenue by the GROSS quantity, so the repro order (£1,000 of lines, £400
 * refunded, 100 units at £6) read **0% on /products and 40% on Deep Dive**. 0%
 * is the number a buyer would act on to delist a healthy product.
 *
 * Customer 360 had the mirror problem across two panels on ONE page: the
 * Products table reads customer_product_stats (net), while "Most profitable"
 * below it summed raw line totals (gross). A customer's £500 order with £400
 * refunded showed £100 spent in the table and £400 gross profit at 80% in the
 * panel — a product they sent back topping their most-profitable list.
 *
 * Both are asserted against the SAME seeded order, so the test states the thing
 * that actually matters: the pages agree with each other, and with arithmetic
 * anyone can do by hand.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let deepdive: typeof import("./deepdive");
let recompute: typeof import("./recompute");
let productProfile: typeof import("./product-profile");
let customerProfile: typeof import("@/lib/crm/customer-profile");

before(async () => {
  ({ pg } = await installTestDb());
  deepdive = await import("./deepdive");
  recompute = await import("./recompute");
  productProfile = await import("./product-profile");
  customerProfile = await import("@/lib/crm/customer-profile");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const CUSTOMER = "ada@example.com";

/** £1,000 of lines, £400 refunded, 100 units, £6/unit cost.
 *  net revenue 600 · net units 60 · margin (600 - 6*60)/600 = 40% */
async function seed() {
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (1, 'completed', 1000, 400, 0, '2026-03-01T12:00:00Z', $1)`,
    [CUSTOMER],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (10, 1, 7, 'Widget', 100, 1000)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (7, 'Widget', 'publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (7, 6)`);
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count) VALUES ($1,'manual',$1,1)`,
    [CUSTOMER],
  );
  await recompute.runRecompute();
}

test("Product 360 and Deep Dive report the same margin for the same product", async () => {
  await seed();
  const profile = await productProfile.getProductProfile(7);
  const [leaderboard] = await deepdive.productLeaderboard(10);

  assert.equal(profile?.summary.marginPct, 40, "(600 - 6*60) / 600 — net revenue over net units");
  assert.equal(
    profile?.summary.marginPct,
    Number(leaderboard.margin),
    "two pages, one product, one answer",
  );
  assert.equal(profile?.summary.unitsSold, 100, "the units card still means what shipped");
  assert.equal(Math.round(profile?.summary.revenue ?? 0), 600, "…beside revenue net of the refund");
});

test("Customer 360: 'Most profitable' agrees with the Products table above it", async () => {
  await seed();
  const profile = await customerProfile.getCustomerProfile(CUSTOMER);
  const [margin] = profile?.productMargins ?? [];

  assert.ok(margin, "the customer has a costed product");
  assert.equal(Math.round(margin.revenue), 600, "net of the refund, like the table above it");
  assert.equal(Math.round(margin.grossProfit), 240, "600 - 6*60 — cost charged on the same basis");
  assert.equal(margin.marginPct, 40);
});

test("an order with NO refund is untouched on both pages", async () => {
  // The other direction: if the proration were wrong in the ordinary case it
  // would silently move every product's margin in a shop that has never
  // refunded anything.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (2, 'completed', 1000, 0, 0, '2026-03-01T12:00:00Z', $1)`,
    [CUSTOMER],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (20, 2, 8, 'Gadget', 100, 1000)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (8, 'Gadget', 'publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (8, 6)`);
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count) VALUES ($1,'manual',$1,1)`,
    [CUSTOMER],
  );
  await recompute.runRecompute();

  assert.equal((await productProfile.getProductProfile(8))?.summary.marginPct, 40, "(1000 - 6*100)/1000");
  const [margin] = (await customerProfile.getCustomerProfile(CUSTOMER))?.productMargins ?? [];
  assert.equal(Math.round(margin.revenue), 1000);
  assert.equal(Math.round(margin.grossProfit), 400);
});

test("the refund pro-rates across an order's UNCOSTED lines too", async () => {
  // The trap in the Customer 360 fix. netLineTotalSql pro-rates the refund by
  // each line's share of SUM(i.total) OVER (PARTITION BY o.id), so that
  // partition must hold every line of the order. Joining product_cost before
  // the netting would drop the uncosted line and hand its share of the refund
  // to the costed one — overstating the refund against exactly the products
  // this panel ranks.
  //
  // Order: £600 costed + £400 uncosted = £1,000, £500 refunded.
  // The costed line's share is 600/1000, so it absorbs £300 → net £300.
  // Charging the whole £500 to it would give £100, a third of the truth.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (3, 'completed', 1000, 500, 0, '2026-03-01T12:00:00Z', $1)`,
    [CUSTOMER],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total) VALUES
       (30, 3, 9, 'Costed', 60, 600),
       (31, 3, 11, 'Uncosted', 40, 400)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (9,'Costed','publish'), (11,'Uncosted','publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (9, 1)`);
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count) VALUES ($1,'manual',$1,1)`,
    [CUSTOMER],
  );
  await recompute.runRecompute();

  const [margin] = (await customerProfile.getCustomerProfile(CUSTOMER))?.productMargins ?? [];
  assert.equal(margin.productId, 9);
  assert.equal(Math.round(margin.revenue), 300, "its own share of the refund, not the whole refund");
});

/**
 * THE "NET PROFIT" CARD AND THE PANEL BELOW IT, ON THE SAME SCREEN.
 *
 * The five-card profitability row summed RAW line totals for revenue and charged
 * cost on the FULL quantity — including units the customer sent back — and then
 * subtracted the whole customer's ex-VAT refund from that. Two errors
 * compounding: a returned item costs nothing (it is back on the shelf), and the
 * refund had already been left in the revenue it was being subtracted from.
 *
 * On this seed the card read "Net profit £0" while "Most profitable", inches
 * below it, reported £240 for the same product on the same order. £240 is right:
 * net revenue £600 (£1,000 less the £400 refund) minus net cost £360 (60 units
 * kept, at £6).
 */
test("Net profit agrees with the product panel beneath it", async () => {
  await seed();
  const profile = (await customerProfile.getCustomerProfile(CUSTOMER))!;
  const p = profile.profitability!;

  // Hand arithmetic, stated so the number can be checked without running this.
  assert.equal(p.revenueCovered, 600, "£1,000 of lines less the £400 refund");
  assert.equal(p.grossProfit, 240, "£600 net revenue − £360 net cost (60 kept units × £6)");
  assert.equal(p.netProfit, 240, "the refund is already netted per line; deducting it again gave £0");

  const panel = profile.productMargins.find((m) => m.productId === 7)!;
  assert.equal(
    p.netProfit,
    panel.grossProfit,
    "the card and the panel below it describe the same money and must not disagree",
  );
});

test("Net profit does not charge refunds belonging to UNCOSTED products", async () => {
  // Partial cost coverage was the worse case: the old code subtracted the
  // refund across ALL of a customer's lines from a profit computed over only
  // the costed ones, so an uncosted product's return ate a costed product's
  // margin. Here the refund falls entirely on the uncosted line.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized)
     VALUES (2, 'completed', 1000, 500, 0, '2026-03-02T12:00:00Z', $1)`,
    [CUSTOMER],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total) VALUES
       (20, 2, 7, 'Widget', 50, 500),
       (21, 2, 9, 'Uncosted', 50, 500)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status) VALUES (7,'Widget','publish'), (9,'Uncosted','publish')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (7, 6)`);
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count) VALUES ($1,'manual',$1,1)`,
    [CUSTOMER],
  );
  await recompute.runRecompute();

  const p = (await customerProfile.getCustomerProfile(CUSTOMER))!.profitability!;
  // The £500 refund pro-rates 50/50 across the two equal lines, so the costed
  // line keeps £250 of revenue and 25 of its 50 units.
  assert.equal(p.revenueCovered, 250, "the costed line's share after its own £250 of refund");
  assert.equal(p.grossProfit, 100, "£250 − (25 kept units × £6) = £100");
  assert.equal(p.netProfit, 100, "not £100 − £500, which is what the old lump subtraction produced");
});
