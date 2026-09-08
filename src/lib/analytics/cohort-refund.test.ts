import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Cohort-retention revenue must net partial refunds ex-VAT, like total_spent and
 * every other spend metric — cohortSql used to sum line items gross, overstating
 * every cohort by its refunded volume (2026-07-25 audit).
 */

let recompute: typeof import("@/lib/analytics/recompute");
let getClient: typeof import("@/db").getClient;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  recompute = await import("@/lib/analytics/recompute");
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("cohort_retention.revenue nets partial refunds ex-VAT (was gross)", async () => {
  const d = new Date("2026-06-15T10:00:00Z");
  // £120 inc-VAT / £100 ex-VAT order, £48 inc-VAT refunded → ex-VAT refund = 48 × 100/120 = £40.
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "120.00", totalTax: "20.00", refundedTotal: "48.00", emailNormalized: "buyer@x.com", dateCreated: d, datePaid: d },
  ]);
  await db.insert(schema.wooOrderItems).values([
    { id: 10, orderId: 1, productId: 700, name: "Serum", quantity: 1, subtotal: "100.00", total: "100.00" },
  ]);

  const res = await recompute.runRecompute({ trigger: "manual" });
  assert.equal(res.status, "success", res.error ?? "recompute succeeded");

  const { rows } = await getClient().query<{ revenue: number }>(
    `SELECT revenue::float8 AS revenue FROM cohort_retention WHERE cohort_month = '2026-06'`,
  );
  assert.equal(rows.length, 1, "one cohort row for June 2026 (London)");
  assert.equal(Number(rows[0].revenue), 60, "£100 ex-VAT − £40 ex-VAT refund (was £100 gross)");
});
