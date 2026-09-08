import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { assistedSalesSplit, assistedFunnel, assistedPipeline } from "./assisted";

/**
 * CRM-assisted sales analytics (piece 3). An order is "assisted" iff a matching
 * order_drafts row links to it (order_drafts.woo_order_id = o.id). Revenue splits
 * assisted vs organic over a paid, windowed set — NET of refunds, so it ties out
 * with the page's Net revenue card. The funnel cohorts drafts by creation date
 * (created → sent → paid, paid display-derived). Pipeline is a snapshot of OPEN
 * drafts (a working draft, or a sent quote whose order still awaits payment) — a
 * converted (paid) or dead (cancelled/failed) linked order is NOT open.
 */

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const WIN = { from: "2026-06-01", to: "2026-06-30" }; // June 2026 (inclusive `to`)

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await db.insert(schema.wooOrders).values([
    { id: 101, status: "completed", total: "200.00", refundedTotal: "50.00", dateCreated: d("2026-06-10") }, // assisted, paid, £50 refunded
    { id: 102, status: "processing", total: "100.00", dateCreated: d("2026-06-15") }, // assisted, paid
    { id: 103, status: "completed", total: "300.00", dateCreated: d("2026-06-20") }, // organic, paid
    { id: 104, status: "pending", total: "50.00", dateCreated: d("2026-06-12") }, // assisted, awaiting payment
    { id: 105, status: "completed", total: "999.00", dateCreated: d("2026-05-01") }, // organic, paid, OUT of window
    { id: 106, status: "cancelled", total: "80.00", dateCreated: d("2026-06-13") }, // assisted, DEAD (cancelled)
  ]);
  await db.insert(schema.orderDrafts).values([
    { id: 1001, wooOrderId: 101, status: "sent", createdBy: 1, createdAt: d("2026-06-09") }, // A → paid
    { id: 1002, wooOrderId: 102, status: "sent", createdBy: 1, createdAt: d("2026-06-14") }, // B → paid
    { id: 1003, wooOrderId: 104, status: "sent", createdBy: 1, createdAt: d("2026-06-11") }, // C → awaiting payment
    { id: 1004, status: "draft", createdBy: 1, createdAt: d("2026-06-05") }, // D open
    { id: 1005, status: "draft", createdBy: 1, createdAt: d("2026-06-06") }, // E open
    { id: 1006, status: "draft", createdBy: 1, createdAt: d("2026-05-01") }, // F open, created OUT of funnel window
    { id: 1007, wooOrderId: 106, status: "sent", createdBy: 1, createdAt: d("2026-06-13") }, // G → cancelled order (dead, NOT open)
    { id: 1008, status: "draft", currency: "EUR", createdBy: 1, createdAt: d("2026-06-07") }, // H open, foreign currency
  ]);
  await db.insert(schema.orderDraftItems).values([
    { draftId: 1003, name: "c", quantity: 1, unitAmount: "50.00" }, // 50
    { draftId: 1004, name: "d", quantity: 2, unitAmount: "25.00" }, // 50
    { draftId: 1005, name: "e", quantity: 1, unitAmount: "30.00" }, // 30
    { draftId: 1006, name: "f", quantity: 1, unitAmount: "40.00" }, // 40
    { draftId: 1007, name: "g", quantity: 1, unitAmount: "80.00" }, // 80 (dead — excluded)
    { draftId: 1008, name: "h", quantity: 1, unitAmount: "100.00" }, // 100 (EUR)
  ]);
});

test("assistedSalesSplit: NET (post-refund) paid revenue, split assisted vs organic", async () => {
  const s = await assistedSalesSplit(WIN);
  assert.deepEqual(s.assisted, { revenue: 250, orders: 2 }, "101 (200−50 refund) + 102 (100); 104/106 not paid");
  assert.deepEqual(s.organic, { revenue: 300, orders: 1 }, "103 (300); 105 out of window");
  assert.equal(s.assistedPct, 45, "250 / 550 → 45%");
});

test("assistedSalesSplit: no window = all-time (includes the May order)", async () => {
  const s = await assistedSalesSplit();
  assert.deepEqual(s.assisted, { revenue: 250, orders: 2 });
  assert.deepEqual(s.organic, { revenue: 1299, orders: 2 }, "103 (300) + 105 (999)");
  assert.equal(s.assistedPct, Math.round((250 / 1549) * 100)); // 16
});

test("assistedFunnel: cohorts drafts by creation date; paid is display-derived", async () => {
  const f = await assistedFunnel(WIN);
  assert.equal(f.created, 7, "A,B,C,D,E,G,H created in June; F (May) excluded");
  assert.equal(f.sent, 4, "A,B,C,G have a linked store order");
  assert.equal(f.paid, 2, "A→101 completed, B→102 processing; C→pending & G→cancelled are not paid");
  assert.equal(f.sentRate, 57, "4/7 rounded");
  assert.equal(f.paidRate, 50, "2/4");
});

test("assistedPipeline: excludes converted AND dead orders; counts in-flight", async () => {
  // No currency filter → all open drafts (incl. the EUR one). G (cancelled) is
  // excluded (the dead-quote fix); A,B (paid) excluded.
  const p = await assistedPipeline();
  assert.equal(p.openDrafts, 5, "C, D, E, F, H open; A,B converted; G dead");
  assert.equal(p.pipelineValue, 270, "C50 + D50 + E30 + F40 + H100");
});

test("assistedPipeline: base-currency filter drops foreign-currency drafts", async () => {
  const p = await assistedPipeline("GBP");
  assert.equal(p.openDrafts, 4, "H (EUR) excluded; null-currency drafts assumed base");
  assert.equal(p.pipelineValue, 170, "C50 + D50 + E30 + F40 (no EUR H)");
});

test("empty-safe: no orders/drafts → zeroes", async () => {
  await resetTestDb();
  assert.deepEqual(await assistedSalesSplit(WIN), { assisted: { revenue: 0, orders: 0 }, organic: { revenue: 0, orders: 0 }, assistedPct: 0 });
  assert.deepEqual(await assistedFunnel(WIN), { created: 0, sent: 0, paid: 0, sentRate: 0, paidRate: 0 });
  assert.deepEqual(await assistedPipeline("GBP"), { openDrafts: 0, pipelineValue: 0 });
});
