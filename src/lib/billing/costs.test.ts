import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE CSV IMPORTER IS THE ONLY WAY COSTS GET IN, AND EVERY MARGIN FIGURE IN THE
 * APP DEPENDS ON IT.
 *
 * There is no per-product cost field anywhere — no edit control on /products/[id],
 * no PATCH route, nothing in the seed scripts. So until this parser accepts a
 * file, the product leaderboard's margin column, the Product 360 margin card and
 * the whole five-card profitability row on a contact are blank. In production
 * `product_cost` has zero rows.
 *
 * It also had no tests. The one found by inspection: the import page tells the
 * user the header is `product_id,unit_cost`, while the parser only skipped a
 * header whose second cell was exactly `cost` — so following the on-screen
 * instructions counted the header as an invalid data row. Harmless to the data,
 * but it lands in the result summary as `invalid: 1` on the single import that
 * makes margins appear at all, which is exactly when someone is deciding whether
 * the feature works.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let costs: typeof import("./costs");

before(async () => {
  ({ pg } = await installTestDb());
  costs = await import("./costs");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO woo_products (id, name, sku, status) VALUES
       (7, 'Widget', 'WID-1', 'publish'),
       (8, 'Gadget', 'GAD-2', 'publish')`,
  );
});

const costOf = async (productId: number) =>
  (await pg.query<{ cost: string }>(`SELECT cost FROM product_cost WHERE product_id = $1`, [productId])).rows[0]?.cost;

test("the header the import page documents is skipped, not counted as a bad row", async () => {
  const r = await costs.importCostsCsv("product_id,unit_cost\n7,6.00\n8,4.50", 1);
  assert.equal(r.invalid, 0, "the documented header must not be reported as an invalid row");
  assert.equal(r.matched, 2);
  assert.equal(Number(await costOf(7)), 6);
});

test("the other header spellings are skipped too", async () => {
  for (const header of ["product_id,cost", "sku,cost", "id,cost", "product_id,unit_cost", "sku,cost_gbp"]) {
    await resetTestDb();
    await pg.query(`INSERT INTO woo_products (id, name, sku, status) VALUES (7, 'Widget', 'WID-1', 'publish')`);
    const key = header.startsWith("sku") ? "WID-1" : "7";
    const r = await costs.importCostsCsv(`${header}\n${key},6.00`, 1);
    assert.equal(r.invalid, 0, `header "${header}" was counted as a data row`);
    assert.equal(r.matched, 1, `header "${header}" did not import its row`);
  }
});

test("a headerless file still works", async () => {
  const r = await costs.importCostsCsv("7,6.00", 1);
  assert.equal(r.matched, 1);
  assert.equal(r.invalid, 0);
});

test("a real product row is never mistaken for a header", async () => {
  // The header check keys on the SECOND cell, so a product whose id/sku is
  // literally "id" or "sku" is the collision to worry about. Guard the shape
  // that matters: a numeric cost is always data.
  const r = await costs.importCostsCsv("7,6.00\n8,4.50", 1);
  assert.equal(r.matched, 2, "neither row was swallowed as a header");
});

test("SKU rows resolve, case-insensitively", async () => {
  const r = await costs.importCostsCsv("sku,cost\nwid-1,6.00\nGAD-2,4.50", 1);
  assert.equal(r.matched, 2);
  assert.equal(Number(await costOf(7)), 6);
  assert.equal(Number(await costOf(8)), 4.5);
});

test("a thousands-separated cost is not shattered at the first comma", async () => {
  // split(",") used to turn `1,299.00` into a cost of 1 — a 1300× understatement
  // that would read as a 99% margin.
  const r = await costs.importCostsCsv('7,"1,299.00"\n8,1.234,56', 1);
  assert.equal(r.matched, 2);
  assert.equal(Number(await costOf(7)), 1299, "UK thousands separator");
  assert.equal(Number(await costOf(8)), 1234.56, "European decimal convention");
});

test("a BLANK cost is rejected, never written as zero", async () => {
  // Number("") is 0 — finite and not negative — so a half-filled pasted column
  // used to overwrite real costs with 0.00, count itself a success, and make
  // that product read 100% margin.
  await costs.importCostsCsv("7,6.00", 1);
  const r = await costs.importCostsCsv("7,", 1);
  assert.equal(r.invalid, 1);
  assert.equal(r.matched, 0);
  assert.equal(Number(await costOf(7)), 6, "the existing cost survives");
});

test("unknown products are reported, not silently dropped", async () => {
  const r = await costs.importCostsCsv("product_id,cost\n7,6.00\n999,1.00\nNOPE-9,2.00", 1);
  assert.equal(r.matched, 1);
  assert.deepEqual(r.unmatched.sort(), ["999", "NOPE-9"]);
});

test("re-importing updates rather than duplicating", async () => {
  await costs.importCostsCsv("7,6.00", 1);
  await costs.importCostsCsv("7,7.25", 1);
  const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int n FROM product_cost WHERE product_id = 7`);
  assert.equal(rows[0].n, 1);
  assert.equal(Number(await costOf(7)), 7.25);
});
