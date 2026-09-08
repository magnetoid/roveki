// → src/lib/analytics/refresh-customer-metric.test.ts (WordPress push connector — Phase 4)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Phase 4 — instant per-customer money. `refreshCustomerMetric(ck)` is the
 * ck-scoped slice of the global rebuild: it updates ONE customer's ABSOLUTE
 * metric columns (spend/AOV/order counts/last order/cadence) from their own paid
 * orders, so Customer-360 is correct in ~1s after a pushed order — WITHOUT
 * touching the GLOBAL r/f/m quintiles (those only make sense across the whole
 * base and are reconciled by the coalesced global recompute).
 */

let recompute: typeof import("@/lib/analytics/recompute");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  recompute = await import("@/lib/analytics/recompute");
});
after(teardownTestDb);
beforeEach(resetTestDb);

/** Seed an existing woo-sourced metrics row with stale money + fixed r/f/m so we
 * can prove the refresh moves the money and leaves the global quintiles alone. */
async function seedMetric(ck: string) {
  await db.insert(schema.customerMetrics).values({
    customerKey: ck,
    source: "woo",
    email: ck,
    ordersCount: 0,
    paidOrdersCount: 0,
    totalSpent: "0",
    aov: "0",
    rScore: 2,
    fScore: 2,
    mScore: 2,
    rfmScore: "222",
    rfmSegment: "Hibernating",
  });
}

/** Two paid orders (£75 + £25 ex-VAT line totals) for one customer. */
async function seedTwoOrders(ck: string) {
  const d1 = new Date("2026-06-01T10:00:00Z");
  const d2 = new Date("2026-07-01T10:00:00Z");
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "90.00", totalTax: "15.00", emailNormalized: ck, dateCreated: d1, datePaid: d1 },
    { id: 2, status: "completed", total: "30.00", totalTax: "5.00", emailNormalized: ck, dateCreated: d2, datePaid: d2 },
  ]);
  await db.insert(schema.wooOrderItems).values([
    { id: 10, orderId: 1, productId: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" },
    { id: 11, orderId: 2, productId: 701, name: "Cream", quantity: 1, subtotal: "25.00", total: "25.00" },
  ]);
}

test("refreshes absolute money (spend/AOV/counts/last order) for the customer's own orders", async () => {
  await seedMetric("buyer@x.com");
  await seedTwoOrders("buyer@x.com");

  const { updated } = await recompute.refreshCustomerMetric("buyer@x.com");
  assert.equal(updated, 1, "one row updated");

  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "buyer@x.com");
  assert.ok(row);
  assert.equal(Number(row.totalSpent), 100, "spend = £75 + £25 ex-VAT line totals");
  assert.equal(Number(row.aov), 50, "AOV = 100 / 2 paid orders");
  assert.equal(row.paidOrdersCount, 2);
  assert.equal(row.ordersCount, 2);
  assert.equal(Number(row.clv), 100, "clv follows total_spent");
  assert.ok(row.lastOrderAt && new Date(row.lastOrderAt).getTime() === new Date("2026-07-01T10:00:00Z").getTime());
});

test("does NOT touch the global r/f/m quintiles (left for the coalesced recompute)", async () => {
  await seedMetric("buyer@x.com");
  await seedTwoOrders("buyer@x.com");

  await recompute.refreshCustomerMetric("buyer@x.com");

  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "buyer@x.com");
  assert.equal(row?.rScore, 2, "r_score unchanged (global quintile)");
  assert.equal(row?.fScore, 2, "f_score unchanged");
  assert.equal(row?.mScore, 2, "m_score unchanged");
  assert.equal(row?.rfmScore, "222", "rfm_score unchanged");
});

test("UPDATE-only: never creates a row for a customer that has none (recompute's job)", async () => {
  await seedTwoOrders("ghost@x.com"); // orders exist, but no metrics row was seeded
  const { updated } = await recompute.refreshCustomerMetric("ghost@x.com");
  assert.equal(updated, 0, "no existing row → nothing updated");
  assert.equal((await db.select().from(schema.customerMetrics)).length, 0, "and none created");
});

test("folds a merged identity onto the surviving row", async () => {
  await seedMetric("survivor@x.com");
  // survivor@x.com's own order + a merged-away identity's order both count.
  const d1 = new Date("2026-06-01T10:00:00Z");
  const d2 = new Date("2026-07-01T10:00:00Z");
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "90.00", totalTax: "15.00", emailNormalized: "survivor@x.com", dateCreated: d1, datePaid: d1 },
    { id: 2, status: "completed", total: "30.00", totalTax: "5.00", emailNormalized: "old@x.com", dateCreated: d2, datePaid: d2 },
  ]);
  await db.insert(schema.wooOrderItems).values([
    { id: 10, orderId: 1, productId: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" },
    { id: 11, orderId: 2, productId: 701, name: "Cream", quantity: 1, subtotal: "25.00", total: "25.00" },
  ]);
  await db.insert(schema.customerAliases).values({ oldKey: "old@x.com", newKey: "survivor@x.com" });

  // Refreshing via EITHER key updates the surviving row with BOTH orders' spend.
  const { updated } = await recompute.refreshCustomerMetric("old@x.com");
  assert.equal(updated, 1, "the alias folds onto the surviving key");
  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "survivor@x.com");
  assert.equal(Number(row?.totalSpent), 100, "both the surviving + merged-away orders count");
  assert.equal(row?.paidOrdersCount, 2);
});

test("nets partial refunds out of spend (matches the global rebuild)", async () => {
  await seedMetric("refunded@x.com");
  const d1 = new Date("2026-06-01T10:00:00Z");
  // £90 inc-VAT / £75 ex-VAT order, £45 inc-VAT refunded → ex-VAT refund = 45 * 75/90 = 37.5.
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "90.00", totalTax: "15.00", refundedTotal: "45.00", emailNormalized: "refunded@x.com", dateCreated: d1, datePaid: d1 },
  ]);
  await db.insert(schema.wooOrderItems).values([
    { id: 10, orderId: 1, productId: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" },
  ]);

  await recompute.refreshCustomerMetric("refunded@x.com");
  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "refunded@x.com");
  assert.equal(Number(row?.totalSpent), 37.5, "£75 ex-VAT − £37.50 ex-VAT refund");
});

test("skips the write while a recompute is running (unshielded-write guard, 2026-07-25 audit)", async () => {
  const { tryAcquireLock, releaseLock } = await import("@/lib/db-lock");
  await seedMetric("buyer@x.com");
  await seedTwoOrders("buyer@x.com");

  // Hold the recompute lock → isRecomputeRunning() is true.
  const token = await tryAcquireLock("recompute", 900);
  assert.ok(token, "acquired the recompute lock for the test");
  try {
    const { updated } = await recompute.refreshCustomerMetric("buyer@x.com");
    assert.equal(updated, 0, "no per-customer write during a recompute (it reconciles the row)");
    const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "buyer@x.com");
    assert.equal(Number(row?.totalSpent), 0, "the seeded row is left untouched (was overwritten to 100)");
  } finally {
    await releaseLock("recompute", token ?? undefined);
  }
});
