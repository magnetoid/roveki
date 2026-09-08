// → src/lib/crm/tracking-ecommerce.test.ts (WordPress push connector — Phase 3)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Phase 3 — analytics ecommerce fidelity. Website revenue must come from the
 * AUTHORITATIVE Woo orders (not the spoofable client 'checkout' event), and the
 * on-site tracker must prefer the plugin-injected Woo globals over DOM scraping.
 */

let tracking: typeof import("@/lib/crm/tracking");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  tracking = await import("@/lib/crm/tracking");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("the tracking snippet prefers plugin-injected Woo globals over DOM scraping", () => {
  const src = readFileSync(join(process.cwd(), "src/app/api/track/embed/route.ts"), "utf8");
  assert.match(src, /var wp = window\.__dermaCrmProduct/, "product view reads the injected product global first");
  assert.match(src, /var wo = window\.__dermaCrmOrder/, "checkout reads the injected order global first");
  assert.match(src, /meta: \{ orderId: wo\.id/, "checkout carries the real order id (+currency/items) in meta");
});

test("getTrackingAnalytics: revenue comes from paid woo_orders, not the client checkout event", async () => {
  const now = new Date();
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "100.00", emailNormalized: "buyer@x.com", datePaid: now, dateCreated: now },
    { id: 2, status: "completed", total: "50.00", emailNormalized: "other@x.com", datePaid: now, dateCreated: now },
    // Unpaid → excluded from revenue even though its "total" is huge.
    { id: 3, status: "pending", total: "999.00", emailNormalized: "unpaid@x.com", dateCreated: now },
  ]);
  await db.insert(schema.trackingEvents).values([
    // An identified on-site visitor who is buyer@x.com.
    { visitorId: "v1", type: "identify", customerKey: "buyer@x.com", createdAt: now },
    // A FORGED client checkout with an enormous value — must not affect revenue.
    { visitorId: "v2", type: "checkout", value: "999999", createdAt: now },
  ]);

  const a = await tracking.getTrackingAnalytics(30);
  assert.equal(a.commerce.paidOrders, 2, "two paid orders in the window");
  assert.equal(a.commerce.revenue, 150, "revenue = sum of PAID order totals (forged event ignored)");
  assert.equal(a.commerce.attributedOrders, 1, "one paid order matches an identified visitor");
});

test("commerce excludes refunded/cancelled orders that still carry date_paid (2026-07-25 audit)", async () => {
  const now = new Date();
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "100.00", emailNormalized: "a@x.com", datePaid: now, dateCreated: now },
    // Woo keeps date_paid after a refund/cancel — these must NOT count as paid revenue.
    { id: 2, status: "refunded", total: "300.00", emailNormalized: "b@x.com", datePaid: now, dateCreated: now },
    { id: 3, status: "cancelled", total: "200.00", emailNormalized: "c@x.com", datePaid: now, dateCreated: now },
  ]);

  const a = await tracking.getTrackingAnalytics(30);
  assert.equal(a.commerce.paidOrders, 1, "only the completed order counts (was 3 at gross)");
  assert.equal(a.commerce.revenue, 100, "refunded/cancelled excluded despite date_paid (was 600)");
});
