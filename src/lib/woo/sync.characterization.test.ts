// → src/lib/woo/sync.characterization.test.ts (A1.3, v0.5.81)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * CHARACTERIZATION of the Woo sync — the executable twin of ADR 0007
 * (WooCommerce access is strictly READ-ONLY). Pins, against the real schema
 * and captured HTTP traffic:
 *  1. every request the sync makes is a GET — no write method can ever reach
 *     the store;
 *  2. an incremental run lands orders + line items + billing contacts with
 *     email normalization, and stamps a successful sync_runs row;
 *  3. re-running on identical store data is idempotent (upserts, no dupes);
 *  4. the cross-instance lock refuses a second concurrent sync, and a held
 *     recompute lock defers the sync cleanly.
 */

const ORDERS = [
  {
    id: 9001,
    number: "9001",
    status: "completed",
    currency: "GBP",
    total: "120.00",
    total_tax: "20.00",
    discount_total: "0.00",
    customer_id: 77,
    date_created_gmt: "2026-07-01T10:00:00",
    date_modified_gmt: "2026-07-02T09:00:00",
    date_paid_gmt: "2026-07-01T10:05:00",
    billing: {
      email: "  Buyer.One@X.COM ", // pins trim+lowercase normalization
      first_name: "Buyer",
      last_name: "One",
      phone: "07123 456789",
      company: "Acme Clinic Ltd",
      address_1: "1 High St",
      city: "London",
      postcode: "N1 1AA",
      country: "GB",
    },
    line_items: [
      { id: 1, product_id: 501, name: "Serum", sku: "SER-1", quantity: 2, subtotal: "100.00", total: "100.00" },
    ],
  },
  {
    id: 9002,
    number: "9002",
    status: "processing",
    currency: "GBP",
    total: "60.00",
    total_tax: "10.00",
    date_created_gmt: "2026-07-03T11:00:00",
    date_modified_gmt: "2026-07-03T11:00:00",
    billing: { email: "buyer.two@x.com", first_name: "Buyer", last_name: "Two" },
    line_items: [
      { id: 2, product_id: 502, name: "Cream", quantity: 1, subtotal: "50.00", total: "50.00" },
    ],
  },
];

let sync: typeof import("@/lib/woo/sync");
let settings: typeof import("@/lib/settings");
let locks: typeof import("@/lib/db-lock");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

function stubStore(): FetchStub {
  return installFetchStub([
    { match: /\/wp-json\/wc\/v3\/products\/categories/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/products/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/customers/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/orders/, reply: { json: ORDERS } },
  ]);
}

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  locks = await import("@/lib/db-lock");
  sync = await import("@/lib/woo/sync");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  stub = stubStore();
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
  // Seed the orders watermark so the incremental run takes the single
  // modified_after pass instead of the month-windowed 2015 backfill.
  await db.insert(schema.syncState).values({
    entity: "orders",
    lastModified: new Date("2026-06-30T00:00:00Z"),
  });
});

test("ADR 0007: an incremental sync only ever GETs — and lands the mirror rows", async () => {
  const result = await sync.runSync({ type: "incremental" });

  assert.ok(stub.calls.length >= 2, "the sync actually hit the store");
  for (const c of stub.calls) {
    assert.equal(c.method, "GET", `Woo access must be read-only, saw ${c.method} ${c.url}`);
  }

  assert.equal(result.entities.orders?.upserted, 2);
  const orders = await db.select().from(schema.wooOrders);
  assert.equal(orders.length, 2);
  const o1 = orders.find((o) => o.id === 9001);
  assert.ok(o1);
  assert.equal(o1.emailNormalized, "buyer.one@x.com", "billing email is trimmed + lowercased");
  assert.equal(o1.itemsCount, 1);

  const items = await db.select().from(schema.wooOrderItems);
  assert.equal(items.length, 2);

  // Billing captured into customer_contact (phone/company/address backfill).
  const contacts = await db.select().from(schema.customerContact);
  const acme = contacts.find((c) => c.customerKey === "buyer.one@x.com");
  assert.ok(acme, "contact created from order billing");
  assert.equal(acme.company, "Acme Clinic Ltd");

  const runs = await db.select().from(schema.syncRuns);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, "success");
});

test("re-running on identical store data is idempotent — no duplicate rows", async () => {
  await sync.runSync({ type: "incremental" });
  const after1 = {
    orders: (await db.select().from(schema.wooOrders)).length,
    items: (await db.select().from(schema.wooOrderItems)).length,
    contacts: (await db.select().from(schema.customerContact)).length,
  };
  await sync.runSync({ type: "incremental" });
  const after2 = {
    orders: (await db.select().from(schema.wooOrders)).length,
    items: (await db.select().from(schema.wooOrderItems)).length,
    contacts: (await db.select().from(schema.customerContact)).length,
  };
  assert.deepEqual(after2, after1, "second run upserted in place");
});

test("cross-instance lock: a held woo-sync lock refuses a second run", async () => {
  const token = await locks.tryAcquireLock("woo-sync", 600);
  assert.ok(token, "test holds the lock");
  try {
    await assert.rejects(() => sync.runSync({ type: "incremental" }), /already running/i);
    assert.equal(stub.calls.length, 0, "refused before any store traffic");
  } finally {
    await locks.releaseLock("woo-sync", token);
  }
});

test("a running recompute defers the sync (never reads mid-rebuild)", async () => {
  const token = await locks.tryAcquireLock("recompute", 900);
  assert.ok(token);
  try {
    await assert.rejects(() => sync.runSync({ type: "incremental" }), /recompute is running/i);
    assert.equal(stub.calls.length, 0);
  } finally {
    await locks.releaseLock("recompute", token);
  }
});

test("#1: reconcile pads its remote window wider than local so a BST-band order isn't false-marked deleted", async () => {
  // A locally-mirrored, active order inside the 90-day reconcile window whose id
  // IS returned by the remote listing (9001 ∈ ORDERS) — it must survive reconcile.
  await db.insert(schema.wooOrders).values({
    id: 9001,
    status: "completed",
    dateCreated: new Date(Date.now() - 10 * 86_400_000),
  });

  await sync.reconcileDeletedOrders(db);

  // The reconcile lists remote ids with `_fields=id`. Its `after` bound MUST be
  // padded earlier than the local `>= now-90d` cutoff (by LOOKBACK_MS), or Woo's
  // dates_are_gmt TZ shift excludes the ~1h band that is present locally and the
  // orders get falsely flagged deleted_remote (audit 2026-07-24 #1).
  const reconcileCall = stub.calls.find((c) => /\/orders\?/.test(c.url) && /_fields=id/.test(c.url));
  assert.ok(reconcileCall, "reconcile issued an id-only orders listing");
  const after = new URL(reconcileCall.url).searchParams.get("after");
  assert.ok(after, "reconcile windows the remote listing with `after`");
  const localCutoff = Date.now() - 90 * 86_400_000;
  assert.ok(
    new Date(after).getTime() <= localCutoff - 24 * 3_600_000,
    `remote \`after\` must be padded >=24h earlier than the local cutoff; got ${after}`,
  );

  // The active order must NOT have been marked deleted_remote.
  const [o] = await db.select().from(schema.wooOrders).where((await import("drizzle-orm")).eq(schema.wooOrders.id, 9001));
  assert.equal(o.status, "completed", "active order kept its status");
});

test("W4: a MISSING orders checkpoint falls back to the bounded history window, never 2015", async () => {
  // Undo the beforeEach watermark — this is the lost-checkpoint scenario.
  const { eq } = await import("drizzle-orm");
  await db.delete(schema.syncState).where(eq(schema.syncState.entity, "orders"));

  await sync.runSync({ type: "incremental" });

  const orderCalls = stub.calls.filter((c) => /\/wp-json\/wc\/v3\/orders\?/.test(c.url));
  assert.ok(orderCalls.length >= 1, "orders were fetched");
  const first = new URL(orderCalls[0].url);
  const after = first.searchParams.get("after");
  assert.ok(after, "the backfill is windowed with an `after` bound");
  assert.ok(
    new Date(after).getUTCFullYear() >= 2024,
    `fallback must respect the configured history window (~24 months), got after=${after}`,
  );
});

test("W5+W11: incremental orders paginate by `modified` and survive a stripped totalpages header", async () => {
  restoreFetch(); // replace the beforeEach stub with a page-aware one
  const bigPage = Array.from({ length: 100 }, (_, i) => ({
    id: 20000 + i,
    number: String(20000 + i),
    status: "completed",
    total: "10.00",
    total_tax: "1.00",
    date_created_gmt: "2026-07-01T10:00:00",
    date_modified_gmt: "2026-07-02T09:00:00",
    billing: { email: `bulk${i}@x.com` },
    line_items: [],
  }));
  stub = installFetchStub([
    { match: /\/wp-json\/wc\/v3\/products\/categories/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/products/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/customers/, reply: { json: [] } },
    // No x-wp-totalpages header anywhere (the stub never sets one): a FULL
    // first page must still trigger a second fetch (audit W11).
    { match: /\/wp-json\/wc\/v3\/orders\?.*[?&]page=1$/, reply: { json: bigPage } },
    { match: /\/wp-json\/wc\/v3\/orders\?/, reply: { json: [] } },
  ]);

  const result = await sync.runSync({ type: "incremental" });

  // The incremental pass is the one carrying modified_after (ORDER_PARAMS puts
  // status=any on EVERY orders call, so that can't distinguish the reconcile).
  const orderCalls = stub.calls.filter((c) => /\/wp-json\/wc\/v3\/orders\?/.test(c.url) && /modified_after=/.test(c.url));
  assert.ok(orderCalls.length >= 2, `full page with no totalpages header must fetch page 2, saw ${orderCalls.length} calls`);
  const first = new URL(orderCalls[0].url);
  assert.equal(first.searchParams.get("orderby"), "modified", "incremental pass orders by modified (checkpoint monotone)");
  assert.equal(result.entities.orders?.upserted, 100);
});
