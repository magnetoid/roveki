import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * The webhook push path (upsertOrderById → processOrderBatch) rewrites an order's
 * line items with a non-transactional delete+reinsert. It must hold WOO_SYNC_LOCK
 * during that write, so a recompute (which skips while isWooSyncRunning()) can't
 * start mid-write and read half-rewritten items — the writer half of the race
 * whose reader-shield shipped in v0.5.158 (2026-07-25 audit). When a full sync
 * already holds the lock, the push defers: the running/next sync covers the order.
 */

let sync: typeof import("@/lib/woo/sync");
let lock: typeof import("@/lib/db-lock");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

const ORDER = {
  id: 6001,
  number: "6001",
  status: "completed",
  currency: "GBP",
  total: "90.00",
  total_tax: "15.00",
  date_created_gmt: "2026-07-10T10:00:00",
  date_modified_gmt: "2026-07-10T10:05:00",
  date_paid_gmt: "2026-07-10T10:02:00",
  billing: { email: "lock.buyer@x.com", first_name: "Lock", last_name: "Buyer" },
  line_items: [{ id: 1, product_id: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" }],
};

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  sync = await import("@/lib/woo/sync");
  lock = await import("@/lib/db-lock");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  stub = installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [ORDER] } }]);
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
});

test("upsertOrderById writes the order when no sync lock is held", async () => {
  const r = await sync.upsertOrderById(6001);
  assert.equal(r.found, true);
  assert.notEqual(r.deferred, true, "not deferred when the lock is free");

  const orders = await db.select().from(schema.wooOrders);
  assert.equal(orders.length, 1, "order upserted");
  assert.equal(orders[0].id, 6001);
  assert.ok(stub.calls.every((c) => c.method === "GET"), "charter: Woo read-only");
});

test("upsertOrderById defers (no write) while WOO_SYNC_LOCK is held by a sync", async () => {
  const token = await lock.tryAcquireLock("woo-sync", 600);
  assert.ok(token, "seeded the sync lock");
  try {
    const r = await sync.upsertOrderById(6001);
    assert.equal(r.deferred, true, "push defers to the running sync");

    const orders = await db.select().from(schema.wooOrders);
    assert.equal(orders.length, 0, "no write happened while a sync held the lock (would tear its read)");
  } finally {
    await lock.releaseLock("woo-sync", token);
  }
});
