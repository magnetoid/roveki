import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { crossSellOpportunities } from "./cross-sell";

/**
 * Cross-sell reach: "bought the anchor, but NOT the partner".
 *
 * This used to be spelled out as a NOT EXISTS evaluated per (pair, buyer) — on
 * live data that meant ~9M index probes to return 12 rows, 35 seconds, and it
 * sat inside the Promise.all behind BOTH /analytics and /insights, so it alone
 * decided how long either page took. It is now the algebraic equivalent:
 *
 *     reach(A,B) = |customers holding A| − |customers holding A and B|
 *
 * which holds because (customer_key, product_id) is unique, so a customer
 * contributes at most one row per product.
 *
 * The tempting shortcut is to read the second term off `product_affinity.pair_count`,
 * since that column already counts co-occurrence. It is WRONG, and the last test
 * here is the one that says so: pair_count counts ORDERS containing both items,
 * while reach is about CUSTOMERS who own both. Someone who bought the two on
 * separate visits owns both — so they are not reachable — but contributes
 * nothing to pair_count. Taking the shortcut would overstate reach, and reach is
 * multiplied by price to produce the "latent revenue" figure the board ranks on.
 */

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
});
after(teardownTestDb);
beforeEach(resetTestDb);

/** Anchor=1 ("Anchor"), Partner=2 ("Partner", £10). */
async function seedPair(opts: { lift?: string; pairCount?: number } = {}) {
  await db.insert(schema.wooProducts).values([
    { id: 1, name: "Anchor", price: "5.00" },
    { id: 2, name: "Partner", price: "10.00" },
  ]);
  await db.insert(schema.productAffinity).values([
    {
      productA: 1,
      productB: 2,
      productBName: "Partner",
      pairCount: opts.pairCount ?? 5,
      lift: opts.lift ?? "2.0000",
      confidence: "0.500000",
    },
  ]);
}

const owns = (customerKey: string, productId: number) => ({ customerKey, productId });

test("reach counts anchor buyers who do NOT hold the partner", async () => {
  await seedPair();
  await db.insert(schema.customerProductStats).values([
    owns("a", 1), // anchor only  → reachable
    owns("b", 1), // anchor only  → reachable
    owns("c", 1),
    owns("c", 2), // holds both   → NOT reachable
    owns("d", 2), // partner only → not an anchor buyer at all
  ]);

  const [top] = await crossSellOpportunities(12);
  assert.equal(top.reach, 2, "a and b are reachable; c holds both; d never bought the anchor");
  assert.equal(top.latentRevenue, 20, "reach 2 × £10 partner price");
});

test("a pair with no unreached audience is dropped, not shown with reach 0", async () => {
  await seedPair();
  await db.insert(schema.customerProductStats).values([
    owns("c", 1),
    owns("c", 2), // the only anchor buyer already holds the partner
  ]);
  assert.deepEqual(await crossSellOpportunities(12), [], "reach 0 must not surface as an opportunity");
});

test("an anchor nobody has bought yields no opportunity", async () => {
  await seedPair();
  await db.insert(schema.customerProductStats).values([owns("d", 2)]);
  // The old query got this from an INNER JOIN finding no buyer rows; the new one
  // must get it from the join to `owners`, not from a NULL arithmetic result.
  assert.deepEqual(await crossSellOpportunities(12), []);
});

test("the statistical floor still applies (pair_count >= 3, lift > 1)", async () => {
  await db.insert(schema.wooProducts).values([
    { id: 1, name: "Anchor", price: "5.00" },
    { id: 2, name: "Partner", price: "10.00" },
  ]);
  await db.insert(schema.productAffinity).values([
    { productA: 1, productB: 2, productBName: "Partner", pairCount: 2, lift: "9.0000" }, // too few pairs
    { productA: 1, productB: 3, productBName: "Weak", pairCount: 50, lift: "0.9000" }, // lift <= 1
  ]);
  await db.insert(schema.customerProductStats).values([owns("a", 1), owns("b", 1)]);
  assert.deepEqual(await crossSellOpportunities(12), [], "neither pair clears the reliability floor");
});

test("owning both across SEPARATE orders removes reach, even though pair_count never saw it", async () => {
  // The trap. product_affinity.pair_count counts ORDERS holding both items, so a
  // customer who bought them on two visits contributes 0 to it — while genuinely
  // owning both, and therefore being unreachable. Seed pair_count deliberately
  // LOW relative to the customer overlap: anything deriving reach from
  // pair_count would report a reachable audience here. The correct answer is
  // that only "a" is reachable.
  await seedPair({ pairCount: 3 });
  await db.insert(schema.customerProductStats).values([
    owns("a", 1), // anchor only → reachable
    owns("b", 1),
    owns("b", 2), // owns both, bought separately → NOT reachable
    owns("c", 1),
    owns("c", 2), // owns both, bought separately → NOT reachable
  ]);

  const [top] = await crossSellOpportunities(12);
  assert.equal(top.reach, 1, "only 'a' lacks the partner; pair_count is irrelevant to that");
  assert.equal(top.latentRevenue, 10);
});
