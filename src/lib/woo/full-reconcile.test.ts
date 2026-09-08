import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * Weekly FULL order reconcile (2026-07-25 audit): the daily reconcile only
 * re-checks orders CREATED in the last 90 days, so an order trashed later than
 * that stayed `completed` locally forever — a permanent revenue overcount with
 * no self-heal. The weekly id-only sweep diffs ALL local non-deleted rows
 * against ALL remote ids, regardless of age.
 */

let sync: typeof import("@/lib/woo/sync");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  sync = await import("@/lib/woo/sync");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
  // Local mirror: an old order (#1, created 120d ago — since trashed remotely)
  // and a recent live one (#2). The remote store only lists #2.
  await db.insert(schema.wooOrders).values([
    { id: 1, status: "completed", total: "100.00", emailNormalized: "old@x.com", dateCreated: daysAgo(120), datePaid: daysAgo(120) },
    { id: 2, status: "completed", total: "50.00", emailNormalized: "new@x.com", dateCreated: daysAgo(10), datePaid: daysAgo(10) },
  ]);
  stub = installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [{ id: 2 }] } }]);
});

const statusOf = async (id: number) =>
  (await db.select().from(schema.wooOrders)).find((o) => o.id === id)?.status;

test("an order trashed >90d after creation: the windowed reconcile misses it, the full sweep catches it", async () => {
  // The daily windowed pass never even scans #1 (created outside the 90d window) — the bug.
  const windowed = await sync.reconcileDeletedOrders(db as never);
  assert.equal(windowed.marked, 0, "windowed pass can't see it");
  assert.equal(await statusOf(1), "completed", "old trashed order still counted (the overcount)");

  // The weekly full sweep diffs the whole history.
  const full = await sync.reconcileDeletedOrdersFull(db as never);
  assert.equal(full.marked, 1, "full sweep marks the vanished order");
  assert.equal(await statusOf(1), "deleted_remote", "revenue leaves every paid-status query");
  assert.equal(await statusOf(2), "completed", "the live order is untouched");

  assert.ok(stub.calls.every((c) => c.method === "GET"), "charter: Woo is read-only");
});

test("the full sweep is watermarked to run at most weekly", async () => {
  assert.equal(await sync.fullReconcileDue(db as never), true, "due when never run");
  await sync.reconcileDeletedOrdersFull(db as never);
  assert.equal(await sync.fullReconcileDue(db as never), false, "not due again for a week");
});

test("an implausibly empty remote listing marks nothing (fail-safe guard)", async () => {
  stub = installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [] } }]);
  const full = await sync.reconcileDeletedOrdersFull(db as never);
  assert.equal(full.marked, 0, "refused to flag the whole store as deleted");
  assert.equal(await statusOf(1), "completed");
  assert.equal(await statusOf(2), "completed");
});
