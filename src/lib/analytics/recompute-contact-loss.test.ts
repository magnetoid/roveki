import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A contact with deliberate CRM work (notes/tasks/deals/profile/tags/…) must
 * never lose its customer_metrics spine. Before the safety net, a manual or
 * subscriber contact whose `source` had been clobbered to 'woo' after a purchase
 * was DELETEd by the recompute and — having no current paid order — never
 * rebuilt, silently orphaning all its CRM work (2026-07-25 audit, P2).
 *
 * The recompute now re-creates a minimal 'manual' spine for any customer_key
 * still referenced by CRM-work tables but missing a metrics row — recovering
 * both future refund-demotions and rows already damaged under older code —
 * while leaving genuine woo non-buyers dropped and never resurrecting a
 * merged-away identity.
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

async function hasMetric(ck: string): Promise<boolean> {
  const { rows } = await getClient().query("SELECT 1 FROM customer_metrics WHERE customer_key = $1", [ck]);
  return rows.length > 0;
}

test("a contact with a note survives recompute even as a woo non-buyer (was deleted)", async () => {
  // Simulates a manual/subscriber contact whose source was clobbered to 'woo'
  // by a past purchase; the order has since been refunded (no paid order now).
  await db.insert(schema.customerMetrics).values({ customerKey: "jane@x.com", source: "woo", email: "jane@x.com" });
  await db.insert(schema.notes).values({ customerKey: "jane@x.com", authorId: 1, body: "Called about a reorder" });

  const res = await recompute.runRecompute({ trigger: "manual" });
  assert.equal(res.status, "success", res.error ?? "recompute succeeded");

  assert.ok(await hasMetric("jane@x.com"), "jane's spine must survive (her note would otherwise be orphaned)");
  const { rows } = await getClient().query<{ source: string }>(
    "SELECT source FROM customer_metrics WHERE customer_key = $1",
    ["jane@x.com"],
  );
  assert.equal(rows[0]?.source, "manual", "resurfaced as a manual lead");
});

test("a woo non-buyer with NO CRM work is correctly dropped (safety net is scoped)", async () => {
  await db.insert(schema.customerMetrics).values({ customerKey: "ghost@x.com", source: "woo", email: "ghost@x.com" });

  const res = await recompute.runRecompute({ trigger: "manual" });
  assert.equal(res.status, "success", res.error ?? "recompute succeeded");

  assert.equal(await hasMetric("ghost@x.com"), false, "no CRM work → not resurrected");
});

test("a merged-away identity is not resurrected even if it has a note", async () => {
  await db.insert(schema.customerMetrics).values({ customerKey: "old@x.com", source: "woo", email: "old@x.com" });
  await db.insert(schema.customerAliases).values({ oldKey: "old@x.com", newKey: "new@x.com" });
  await db.insert(schema.notes).values({ customerKey: "old@x.com", authorId: 1, body: "pre-merge note" });

  const res = await recompute.runRecompute({ trigger: "manual" });
  assert.equal(res.status, "success", res.error ?? "recompute succeeded");

  assert.equal(await hasMetric("old@x.com"), false, "merged-away key must stay dropped");
});

test("a normal woo buyer is still rebuilt with correct spend (regression guard)", async () => {
  const d = new Date("2026-06-15T10:00:00Z");
  await db.insert(schema.wooOrders).values({
    id: 1, status: "completed", total: "120.00", totalTax: "20.00",
    emailNormalized: "buyer@x.com", dateCreated: d, datePaid: d,
  });
  await db.insert(schema.wooOrderItems).values({
    id: 10, orderId: 1, productId: 700, name: "Serum", quantity: 1, subtotal: "100.00", total: "100.00",
  });

  const res = await recompute.runRecompute({ trigger: "manual" });
  assert.equal(res.status, "success", res.error ?? "recompute succeeded");

  const { rows } = await getClient().query<{ source: string; total_spent: number }>(
    "SELECT source, total_spent::float8 total_spent FROM customer_metrics WHERE customer_key = $1",
    ["buyer@x.com"],
  );
  assert.equal(rows.length, 1, "buyer rebuilt");
  assert.equal(rows[0].source, "woo", "genuine woo buyer");
  assert.equal(Number(rows[0].total_spent), 100, "£100 ex-VAT");
});
