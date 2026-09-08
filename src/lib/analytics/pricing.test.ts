import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * EVERY FIGURE HERE IS HAND-DERIVED IN THE ASSERTION.
 *
 * A pricing number that nobody can reproduce on paper will not survive its first
 * argument with a clinic, so the seeds are tiny and deliberate and each expected
 * value shows its arithmetic.
 *
 * The case that decides whether any of it means anything: 16% of real line items
 * have `total = 0` — "Buy 4 Get 1 Free" allocations and bundled aftercare. They
 * are not prices. If they were averaged in, every product would appear to sell
 * far below its actual rate and the whole comparison would be noise pointing the
 * wrong way.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let lib: typeof import("./pricing");

before(async () => {
  ({ pg } = await installTestDb());
  lib = await import("./pricing");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(`INSERT INTO woo_products (id, name, sku, status) VALUES (7, 'Sculptra', 'SCU-1', 'publish')`);
});

/** One order with one line. `sub` defaults to `total` (no discount). */
let orderSeq = 1000;
async function line(
  email: string,
  opts: { qty: number; total: number; sub?: number; productId?: number; status?: string },
) {
  const id = orderSeq++;
  await pg.query(
    `INSERT INTO woo_orders (id, status, email, email_normalized, total, date_created)
     VALUES ($1, $2, $3, $3, $4, now())`,
    [id, opts.status ?? "completed", email, String(opts.total)],
  );
  // woo_order_items.id is WooCommerce's own line-item id, not a serial — it has
  // to be supplied.
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, subtotal, total)
     VALUES ($1, $1, $2, 'Sculptra', $3, $4, $5)`,
    [id, opts.productId ?? 7, opts.qty, String(opts.sub ?? opts.total), String(opts.total)],
  );
}

test("unit price is per unit, not per line", async () => {
  // One line of 4 at £240 is £60 each — it must compare with a line of 1 at £60,
  // not read as a £240 customer.
  await line("a@x.com", { qty: 4, total: 240 });
  await line("b@x.com", { qty: 1, total: 60 });
  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.avgPaid, 60, "both lines are £60/unit");
  assert.equal(s.units, 5, "4 + 1");
  assert.equal(s.clinics, 2);
});

test("THE ONE THAT MATTERS: free lines are excluded, and counted", async () => {
  await line("a@x.com", { qty: 1, total: 100 });
  await line("b@x.com", { qty: 1, total: 100 });
  await line("c@x.com", { qty: 1, total: 0 }); // "buy 2 get 1 free"

  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.avgPaid, 100, "a free unit is not a £0 price — averaging it would give £66.67");
  assert.equal(s.lines, 2, "only the two real prices count");
  assert.equal(s.freeLines, 1, "and the exclusion is reported, not hidden");
  assert.equal(s.clinics, 2);
});

test("discount depth compares total against subtotal on the same lines", async () => {
  await line("a@x.com", { qty: 1, total: 80, sub: 100 }); // 20% off
  await line("b@x.com", { qty: 1, total: 100, sub: 100 }); // full price
  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.avgList, 100, "list is 100 on both");
  assert.equal(s.avgPaid, 90, "(80 + 100) / 2");
  assert.equal(s.discountDepthPct, 10, "(100 - 90) / 100");
});

test("median is reported alongside the mean, because one outlier moves the mean", async () => {
  for (const e of ["a", "b", "c", "d"]) await line(`${e}@x.com`, { qty: 1, total: 100 });
  await line("e@x.com", { qty: 1, total: 500 });
  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.avgPaid, 180, "(100*4 + 500) / 5 — dragged by one line");
  assert.equal(s.medianPaid, 100, "the price four of the five actually pay");
  assert.equal(s.maxPaid, 500);
});

test("unpaid orders are not prices", async () => {
  await line("a@x.com", { qty: 1, total: 100 });
  await line("b@x.com", { qty: 1, total: 10, status: "cancelled" });
  await line("c@x.com", { qty: 1, total: 10, status: "pending" });
  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.avgPaid, 100, "a cancelled order never charged anyone anything");
  assert.equal(s.clinics, 1);
});

test("a clinic is compared against the market, with the sign the right way round", async () => {
  await line("cheap@x.com", { qty: 1, total: 80 });
  await line("cheap@x.com", { qty: 1, total: 80 });
  await line("full@x.com", { qty: 1, total: 100 });
  await line("full@x.com", { qty: 1, total: 100 });
  // market = (80 + 80 + 100 + 100) / 4 = 90
  const rows = await lib.clinicPricing("cheap@x.com");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].avgPaid, 80);
  assert.equal(rows[0].marketAvg, 90);
  assert.ok(rows[0].variancePct < 0, "paying less than the market must read NEGATIVE");
  assert.equal(Math.round(rows[0].variancePct * 100) / 100, -11.11, "(80 - 90) / 90");
});

test("a one-off purchase is not evidence of a pricing arrangement", async () => {
  await line("once@x.com", { qty: 1, total: 40 });
  assert.deepEqual(await lib.clinicPricing("once@x.com"), [], "default minLines = 2 excludes it");
  const relaxed = await lib.clinicPricing("once@x.com", { minLines: 1 });
  assert.equal(relaxed.length, 1, "…and it is reachable when explicitly asked for");
});

test("outliers rank by MONEY, not by percentage", async () => {
  // A big discount on a cheap item vs a small one on an expensive item: the
  // second is what actually costs money, and a percentage sort buries it.
  await pg.query(`INSERT INTO woo_products (id, name, sku, status) VALUES (8, 'Mask', 'MSK', 'publish')`);
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES
    ('mask@x.com','mask@x.com','Masky'), ('scu@x.com','scu@x.com','Scully'),
    ('m2@x.com','m2@x.com','M2'), ('s2@x.com','s2@x.com','S2')`);
  // Mask market ≈ £3; mask@x.com pays £2 (-33%) on 3 units  -> gap ≈ £3
  for (let i = 0; i < 3; i++) await line("mask@x.com", { qty: 1, total: 2, productId: 8 });
  for (let i = 0; i < 3; i++) await line("m2@x.com", { qty: 1, total: 4, productId: 8 });
  // Sculptra market ≈ £250; scu@x.com pays £230 (-8%) on 30 units -> gap ≈ £600
  for (let i = 0; i < 3; i++) await line("scu@x.com", { qty: 10, total: 2300 });
  for (let i = 0; i < 3; i++) await line("s2@x.com", { qty: 10, total: 2700 });

  const out = await lib.pricingOutliers({ direction: "below", minLines: 3, limit: 5 });
  assert.equal(out[0].customerKey, "scu@x.com", "the expensive product's small discount costs far more");
  assert.ok(out[0].gapValue > out[1].gapValue);
  assert.ok(Math.abs(out[0].variancePct) < Math.abs(out[1].variancePct),
    "and it does so despite being the SMALLER percentage — the point of the ordering");
});

test("outliers can be read the other way too", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES
    ('over@x.com','over@x.com','Over'), ('base@x.com','base@x.com','Base')`);
  for (let i = 0; i < 3; i++) await line("over@x.com", { qty: 1, total: 300 });
  for (let i = 0; i < 3; i++) await line("base@x.com", { qty: 1, total: 200 });
  const out = await lib.pricingOutliers({ direction: "above", minLines: 3, limit: 5 });
  assert.equal(out[0].customerKey, "over@x.com");
  assert.ok(out[0].variancePct > 0, "paying over the market reads POSITIVE");
});

test("WooCommerce's product_id 0 sentinel is not treated as a product", async () => {
  // Found against production. product_id 0 marks a deleted or custom line — a
  // handwritten "misc charge", a removed SKU. Grouping by it pools unrelated
  // items into one pseudo-product and averages their prices together, producing
  // a "market rate" for a thing that does not exist. Two of the five biggest
  // reported outliers were this artefact, one of them reading −84%.
  await pg.query(`INSERT INTO customer_metrics (customer_key, email) VALUES ('a@x.com','a@x.com')`);
  for (let i = 0; i < 3; i++) await line("a@x.com", { qty: 1, total: 5, productId: 0 });
  for (let i = 0; i < 3; i++) await line("b@x.com", { qty: 1, total: 500, productId: 0 });

  assert.equal(await lib.productPriceSpread(0), null, "there is no product 0 to have a price");
  assert.deepEqual(await lib.clinicPricing("a@x.com", { minLines: 1 }), []);
  const out = await lib.pricingOutliers({ minLines: 1, limit: 10 });
  assert.deepEqual(out, [], "a deleted-line sentinel must never appear as an outlier");
});

test("a product nobody has bought returns null rather than a row of zeroes", async () => {
  assert.equal(await lib.productPriceSpread(7), null);
});

test("a product sold ONLY as a freebie is null, not £0", async () => {
  // The trap: `count(*) = 0` after the exclusion must not fall through to a
  // confident "average price: £0.00".
  await line("a@x.com", { qty: 1, total: 0 });
  assert.equal(await lib.productPriceSpread(7), null, "no priced lines means no price, not a zero price");
});

/**
 * MERGED CLINICS ARE ONE CLINIC.
 *
 * Orders keep arriving under a merged-away address forever, because the Woo
 * mirror re-imports them. Keying on the raw billing email therefore splits one
 * clinic into several — and on the contact page that produced two panels
 * flatly contradicting each other about the same clinic and the same product:
 * this card reported "29% above the market" while the Products table above it,
 * which folds aliases correctly, showed them fractionally BELOW it.
 */
test("a merged clinic is priced from ALL its orders, under either address", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES
    ('admin@smith.com','admin@smith.com','Smith'), ('other@x.com','other@x.com','Other')`);
  // Eight lines at £180 under the OLD address, two at £250 under the surviving one.
  for (let i = 0; i < 8; i++) await line("orders@smith.com", { qty: 1, total: 180 });
  for (let i = 0; i < 2; i++) await line("admin@smith.com", { qty: 1, total: 250 });
  await pg.query(
    `INSERT INTO customer_aliases (old_key, new_key, merged_at) VALUES ('orders@smith.com','admin@smith.com', now())`,
  );

  const rows = await lib.clinicPricing("admin@smith.com");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].units, 10, "all ten units belong to this one clinic, not just the surviving address's two");
  assert.equal(rows[0].avgPaid, 194, "(180×8 + 250×2) / 10 — not £250");
});

test("a merged clinic counts ONCE toward a product's clinic count", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email) VALUES ('admin@smith.com','admin@smith.com')`);
  await line("orders@smith.com", { qty: 1, total: 180 });
  await line("admin@smith.com", { qty: 1, total: 250 });
  await line("someone@else.com", { qty: 1, total: 190 });
  await pg.query(
    `INSERT INTO customer_aliases (old_key, new_key, merged_at) VALUES ('orders@smith.com','admin@smith.com', now())`,
  );

  const s = (await lib.productPriceSpread(7))!;
  assert.equal(s.clinics, 2, "two clinics bought this, not three — one of them under two addresses");
});

test("outliers do not report a merged-away address as its own nameless clinic", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES
    ('admin@smith.com','admin@smith.com','Smith'), ('base@x.com','base@x.com','Base')`);
  for (let i = 0; i < 3; i++) await line("orders@smith.com", { qty: 1, total: 100 });
  for (let i = 0; i < 3; i++) await line("base@x.com", { qty: 1, total: 200 });
  await pg.query(
    `INSERT INTO customer_aliases (old_key, new_key, merged_at) VALUES ('orders@smith.com','admin@smith.com', now())`,
  );

  const out = await lib.pricingOutliers({ direction: "below", minLines: 3, limit: 5 });
  assert.equal(out.length, 1);
  assert.equal(out[0].customerKey, "admin@smith.com", "reported under the surviving key…");
  assert.equal(out[0].customerName, "Smith", "…so it has a name rather than being an unjoinable orphan");
});
