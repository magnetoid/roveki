// → src/app/api/ingest/woo/event/route.test.ts (WordPress push connector — Phase 0)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * The signed store→CRM push endpoint. Pins the "push the trigger, pull the truth"
 * contract: a `{event, id}` makes the CRM fetch the AUTHORITATIVE order from Woo
 * (GET only, charter ADR-0007) and upsert it idempotently; a forged id is a
 * bounded no-op; once paired, a bad HMAC signature is rejected.
 */

const SITE_KEY = "sk_site_test";
const PUSH_SECRET = "abc123def456"; // stand-in HMAC secret

const ORDER = {
  id: 5001,
  number: "5001",
  status: "completed",
  currency: "GBP",
  total: "90.00",
  total_tax: "15.00",
  date_created_gmt: "2026-07-10T10:00:00",
  date_modified_gmt: "2026-07-10T10:05:00",
  date_paid_gmt: "2026-07-10T10:02:00",
  billing: { email: " Push.Buyer@X.COM ", first_name: "Push", last_name: "Buyer" },
  line_items: [{ id: 1, product_id: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" }],
};

let route: typeof import("./route");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

const CUSTOMER = {
  id: 88,
  email: " New.Reg@X.COM ",
  first_name: "New",
  last_name: "Reg",
  date_created_gmt: "2026-07-20T09:00:00",
  date_modified_gmt: "2026-07-20T09:00:00",
};

/** Stub the Woo REST store; `orders` returns the given rows (empty = a forged id). */
function stubStore(orders: unknown[]): FetchStub {
  return installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: orders } }]);
}

/** Stub the Woo customers endpoint (empty = the role filter matched nothing). */
function stubCustomers(customers: unknown[]): FetchStub {
  return installFetchStub([{ match: /\/wp-json\/wc\/v3\/customers/, reply: { json: customers } }]);
}

const sign = (secret: string, body: string) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

function makeReq(bodyObj: unknown, opts: { key?: string | null; sig?: string } = {}): NextRequest {
  const key = opts.key === undefined ? SITE_KEY : opts.key;
  const url = "https://crm.test/api/ingest/woo/event" + (key !== null ? `?key=${encodeURIComponent(key)}` : "");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.sig) headers["x-roveki-signature"] = opts.sig;
  return new Request(url, { method: "POST", headers, body: JSON.stringify(bodyObj) }) as unknown as NextRequest;
}

const wooCalls = () => stub.calls.filter((c) => /wp-json\/wc\/v3/.test(c.url));

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  route = await import("./route");
  route.__setRecomputeOnEvent(false); // don't race resetTestDb with a background recompute
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  route.__resetIngestEventState();
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
    chatWidgetKey: SITE_KEY,
  });
});

test("order.updated pulls the authoritative order and upserts it — GET only", async () => {
  stub = stubStore([ORDER]);
  const res = await route.POST(makeReq({ event: "order.updated", id: 5001 }));
  const json = (await res.json()) as { ok: boolean; upserted: boolean };
  assert.equal(res.status, 200);
  assert.equal(json.upserted, true);

  const orders = await db.select().from(schema.wooOrders);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].id, 5001);
  assert.equal(orders[0].emailNormalized, "push.buyer@x.com", "billing email trimmed + lowercased");
  assert.equal(orders[0].itemsCount, 1);

  assert.ok(wooCalls().length >= 1, "it actually fetched the order");
  for (const c of wooCalls()) assert.equal(c.method, "GET", `charter: Woo is read-only, saw ${c.method} ${c.url}`);
});

test("order.updated instantly refreshes the customer's money (spend/AOV) without the global recompute", async () => {
  // An existing buyer with stale money + a fixed global RFM. Recompute is OFF
  // (see `before`), so any change to spend must come from the targeted refresh.
  await db.insert(schema.customerMetrics).values({
    customerKey: "push.buyer@x.com",
    source: "woo",
    email: "push.buyer@x.com",
    totalSpent: "0",
    aov: "0",
    paidOrdersCount: 0,
    rScore: 2,
    fScore: 2,
    mScore: 2,
    rfmScore: "222",
  });

  stub = stubStore([ORDER]); // one £75 ex-VAT line item
  const res = await route.POST(makeReq({ event: "order.updated", id: 5001 }));
  assert.equal(res.status, 200);

  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "push.buyer@x.com");
  assert.equal(Number(row?.totalSpent), 75, "spend refreshed instantly from the pushed order");
  assert.equal(Number(row?.aov), 75);
  assert.equal(row?.paidOrdersCount, 1);
  // The GLOBAL quintiles are left for the coalesced recompute — untouched here.
  assert.equal(row?.rScore, 2, "r/f/m unchanged by the per-customer refresh");
  assert.equal(row?.mScore, 2);
});

test("a forged / non-existent id is a bounded no-op (no order row)", async () => {
  stub = stubStore([]); // Woo returns an empty include set for an unknown id
  const res = await route.POST(makeReq({ event: "order.updated", id: 999999 }));
  const json = (await res.json()) as { ok: boolean; upserted: boolean };
  assert.equal(json.upserted, false);
  assert.equal((await db.select().from(schema.wooOrders)).length, 0);
});

test("replaying the same order is idempotent (one row)", async () => {
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.created", id: 5001 }));
  route.__resetIngestEventState(); // clear the burst-coalesce so the replay actually re-upserts
  await route.POST(makeReq({ event: "order.updated", id: 5001 }));
  assert.equal((await db.select().from(schema.wooOrders)).length, 1);
});

test("missing site key is rejected (401), no Woo call", async () => {
  stub = stubStore([ORDER]);
  const res = await route.POST(makeReq({ event: "order.updated", id: 5001 }, { key: null }));
  assert.equal(res.status, 401);
  assert.equal(wooCalls().length, 0);
});

test("once paired, a bad HMAC signature is rejected (401)", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: PUSH_SECRET });
  stub = stubStore([ORDER]);
  const res = await route.POST(makeReq({ event: "order.updated", id: 5001 }, { sig: "sha256=deadbeef" }));
  assert.equal(res.status, 401);
  assert.equal(wooCalls().length, 0, "rejected before any Woo fetch");
  assert.equal((await db.select().from(schema.wooOrders)).length, 0);
});

test("once paired, a valid HMAC signature is accepted and upserts", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: PUSH_SECRET });
  stub = stubStore([ORDER]);
  const body = JSON.stringify({ event: "order.updated", id: 5001 });
  // Sign the exact bytes the handler will read.
  const req = new Request(`https://crm.test/api/ingest/woo/event?key=${SITE_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-roveki-signature": sign(PUSH_SECRET, body) },
    body,
  }) as unknown as NextRequest;
  const res = await route.POST(req);
  assert.equal(res.status, 200);
  assert.equal((await db.select().from(schema.wooOrders)).length, 1);
});

test("customer.created pulls the Woo customer and creates a subscriber contact", async () => {
  stub = stubCustomers([CUSTOMER]);
  const res = await route.POST(makeReq({ event: "customer.created", id: 88 }));
  const json = (await res.json()) as { ok: boolean; upserted: boolean };
  assert.equal(json.upserted, true);

  const custs = await db.select().from(schema.wooCustomers);
  assert.equal(custs.length, 1);
  assert.equal(custs[0].emailNormalized, "new.reg@x.com");

  // Visible in Contacts immediately as a subscriber (upgrades to woo on first order).
  const row = (await db.select().from(schema.customerMetrics)).find((m) => m.customerKey === "new.reg@x.com");
  assert.ok(row, "subscriber contact created");
  assert.equal(row.source, "subscriber");
  assert.equal(row.firstName, "New");

  for (const c of wooCalls()) assert.equal(c.method, "GET", `charter: Woo is read-only, saw ${c.method}`);
});

test("customer.created for a non-shopper (role filter → empty) is a no-op", async () => {
  stub = stubCustomers([]);
  const res = await route.POST(makeReq({ event: "customer.created", id: 999 }));
  assert.equal(((await res.json()) as { upserted: boolean }).upserted, false);
  assert.equal((await db.select().from(schema.customerMetrics)).length, 0);
  assert.equal((await db.select().from(schema.wooCustomers)).length, 0);
});

test("a guest order with no email still lands in woo_orders (excluded from metrics later)", async () => {
  stub = stubStore([{ ...ORDER, id: 5002, billing: { first_name: "Guest" } }]);
  const res = await route.POST(makeReq({ event: "order.updated", id: 5002 }));
  assert.equal(res.status, 200);
  const [o] = await db.select().from(schema.wooOrders);
  assert.equal(o.id, 5002);
  assert.equal(o.emailNormalized, null, "no email → null, no metrics row is created by the raw upsert");
});

/* --------------------- delivery-id (retry) de-duplication ------------------ */

test("the SAME delivery arriving twice pulls once — the plugin's retry is absorbed", async () => {
  // The plugin now retries a delivery it never got a 2xx for, and the commonest
  // reason is that we DID handle it and our response missed its 8s timeout. The
  // retry carries the same delivery id, so the second arrival is the same
  // message re-sent, never a newer state.
  stub = stubStore([ORDER]);
  const body = { event: "order.updated", id: 5001, uuid: "11111111-2222-3333-4444-555555555555", attempt: 0 };

  const first = await route.POST(makeReq(body));
  assert.equal(first.status, 200);
  const afterFirst = wooCalls().length;
  assert.ok(afterFirst >= 1, "the first delivery must actually pull");

  const second = await route.POST(makeReq({ ...body, attempt: 1 }));
  const json = (await second.json()) as { ok: boolean; duplicate?: boolean };
  assert.equal(second.status, 200, "a duplicate must answer 200 — an error would be retried again");
  assert.equal(json.duplicate, true);
  assert.equal(wooCalls().length, afterFirst, "the retry must not pull a second time");
});

test("a delivery that was NOT handled stays retryable — the retry ladder must not be cancelled", async () => {
  // The whole point of the plugin's retry ladder (10s…300s, six attempts) is that
  // a delivery we failed to handle gets another chance. Checking and marking the
  // delivery id in one call defeated that completely: the uuid was recorded
  // BEFORE any work ran, so a failure left it marked, and every retry — all of
  // which land inside the 15-minute window — was answered `200 {duplicate:true}`
  // and the event was gone for good.
  //
  // Woo being momentarily unconfigured is the cleanest real instance of "nothing
  // was handled": the route answers 200 (so the plugin doesn't back off) having
  // done nothing at all. The next delivery of that same uuid MUST still pull.
  await settings.mergeCredentials({ wooStoreUrl: "", wooConsumerKey: "", wooConsumerSecret: "" });
  stub = stubStore([ORDER]);
  const uuid = "99999999-0000-0000-0000-00000000dead";

  const skipped = await route.POST(makeReq({ event: "order.updated", id: 5001, uuid }));
  assert.equal(skipped.status, 200, "an unhandled delivery still answers 200 so the plugin doesn't back off");
  assert.equal((await skipped.json() as { skipped?: string }).skipped, "woo not configured");
  assert.equal(wooCalls().length, 0, "nothing was pulled");

  // The store comes back. The plugin retries the same delivery.
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
  const retry = await route.POST(makeReq({ event: "order.updated", id: 5001, uuid, attempt: 1 }));
  const json = (await retry.json()) as { ok: boolean; duplicate?: boolean; upserted?: boolean };
  assert.notEqual(json.duplicate, true, "the retry of an UNHANDLED delivery must not be dismissed as a duplicate");
  assert.equal(json.upserted, true, "it must actually land the order");
  assert.ok(wooCalls().length >= 1, "the retry must pull");

  const orders = await db.select().from(schema.wooOrders);
  assert.equal(orders.length, 1, "the order the plugin kept retrying is in the mirror");
});

test("a DIFFERENT delivery for the same order still pulls — the revenue-undercount guard", async () => {
  // The distinction this whole mechanism turns on. De-duplicating on the ORDER
  // is what dropped a settling `paid` state as a duplicate of the earlier
  // `pending` one and permanently under-counted revenue (2026-07-25 audit).
  // De-duplicating on the DELIVERY must not resurrect that: two genuinely
  // different events for one order have different delivery ids and must both
  // pull.
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.updated", id: 5001, uuid: "aaaaaaaa-0000-0000-0000-000000000001" }));
  const afterFirst = wooCalls().length;

  const res = await route.POST(makeReq({ event: "order.status_changed", id: 5001, uuid: "bbbbbbbb-0000-0000-0000-000000000002" }));
  const json = (await res.json()) as { duplicate?: boolean };
  assert.notEqual(json.duplicate, true, "a distinct delivery must never be treated as a duplicate");
  assert.ok(wooCalls().length > afterFirst, "the settling state must be pulled, not swallowed");
});

test("a plugin too old to send a delivery id still works", async () => {
  // uuid is optional precisely so 1.14.0 and earlier keep delivering while the
  // owner gets round to updating. Two bodies with no uuid must BOTH pull.
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.updated", id: 5001 }));
  const afterFirst = wooCalls().length;
  const res = await route.POST(makeReq({ event: "order.updated", id: 5001 }));
  assert.equal(res.status, 200);
  assert.ok(wooCalls().length > afterFirst, "no uuid means no de-duplication, not a silent drop");
});

/* --------------------------- the widened catalogue ------------------------- */

test("order.deleted marks the order gone — but only once our own pull agrees", async () => {
  // Nothing pushed a deletion before, so a trashed order kept counting toward
  // revenue until a reconcile happened to notice — up to a day. The event alone
  // is NOT evidence: we pull first, and only mark when the store returns nothing.
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.created", id: 5001, uuid: "dddddddd-0000-0000-0000-000000000001" }));
  assert.equal((await db.select().from(schema.wooOrders)).length, 1, "order landed first");

  stub = stubStore([]); // the store no longer has it
  const res = await route.POST(makeReq({ event: "order.deleted", id: 5001, uuid: "dddddddd-0000-0000-0000-000000000002" }));
  const json = (await res.json()) as { deleted?: boolean };
  assert.equal(res.status, 200);
  assert.equal(json.deleted, true);

  const [row] = await db.select().from(schema.wooOrders);
  assert.equal(row.status, "deleted_remote", "the mirror must stop counting it");
});

test("order.deleted does NOT delete an order the store still has", async () => {
  // The guard that matters. A spoofed or mistimed deletion must not be able to
  // erase real revenue — the authoritative pull is what decides.
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.created", id: 5001, uuid: "eeeeeeee-0000-0000-0000-000000000001" }));

  const res = await route.POST(makeReq({ event: "order.deleted", id: 5001, uuid: "eeeeeeee-0000-0000-0000-000000000002" }));
  const json = (await res.json()) as { deleted?: boolean };
  assert.notEqual(json.deleted, true, "the store still returned the order — it must not be marked gone");

  const [row] = await db.select().from(schema.wooOrders);
  assert.notEqual(row.status, "deleted_remote", "real revenue must survive a bogus deletion event");
});

test("the widened order.* names all still pull", async () => {
  // The CRM routes order.* by prefix, so the richer names must keep working
  // without a CRM change. A name that stopped routing would be answered
  // {ignored} and the data would simply never arrive.
  for (const [i, event] of ["order.paid", "order.completed", "order.cancelled", "order.refunded", "order.failed"].entries()) {
    await resetTestDb();
    route.__resetIngestEventState();
    await settings.mergeCredentials({
      wooStoreUrl: "https://test-store.dev",
      wooConsumerKey: "ck_test",
      wooConsumerSecret: "cs_test",
      chatWidgetKey: SITE_KEY,
    });
    stub = stubStore([ORDER]);
    const res = await route.POST(makeReq({ event, id: 5001, uuid: `ffffffff-0000-0000-0000-00000000000${i}` }));
    const json = (await res.json()) as { upserted?: boolean; ignored?: string };
    assert.equal(json.ignored, undefined, `${event} must not be ignored`);
    assert.equal(json.upserted, true, `${event} must pull the authoritative order`);
  }
});

test("customer.updated pulls the customer, and isn't swallowed by a just-fired registration", async () => {
  // Same work as customer.created, but the coalesce key includes the event — so a
  // profile edit landing seconds after the registration isn't discarded as a
  // duplicate of it. That is the shape of the bug that dropped settling orders.
  stub = stubCustomers([CUSTOMER]);
  const created = await route.POST(makeReq({ event: "customer.created", id: 88 }));
  assert.equal(created.status, 200);

  const updated = await route.POST(makeReq({ event: "customer.updated", id: 88 }));
  const json = (await updated.json()) as { coalesced?: boolean; ignored?: string };
  assert.equal(json.ignored, undefined, "customer.updated must be handled, not ignored");
  assert.notEqual(json.coalesced, true, "an edit right after a registration must not be swallowed");
});

/* ------------------------- events are kept, truthfully --------------------- */

test("a successful order pull is recorded on the timeline", async () => {
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.paid", id: 5001, uuid: "rec-0000-0000-0000-000000000001" }));

  const events = await db.select().from(schema.storeEvents);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "order.paid");
  assert.equal(events[0].entityId, 5001);
  assert.equal(events[0].customerKey, "push.buyer@x.com", "attributed to the buyer");
});

test("a pull that finds NOTHING records no event", async () => {
  // The rule that keeps the timeline honest. Recording before/regardless of the
  // pull would put an order on a customer's history that was never fetched and
  // may not exist — an invention that reads as fact, which is worse than a gap.
  stub = stubStore([]);
  const res = await route.POST(makeReq({ event: "order.paid", id: 9999, uuid: "rec-0000-0000-0000-000000000002" }));
  assert.equal(res.status, 200);
  assert.equal((await db.select().from(schema.storeEvents)).length, 0, "no phantom timeline entry");
});

test("the plugin's retry does not double-record the timeline", async () => {
  // In-memory de-duplication is per-instance and best-effort — it was only ever
  // safe because a repeated pull is idempotent. Writing a row per event ends
  // that, so the guard has to hold in the DATABASE. Simulate a retry landing on
  // a different instance by clearing the in-memory state first.
  stub = stubStore([ORDER]);
  const body = { event: "order.paid", id: 5001, uuid: "rec-0000-0000-0000-000000000003" };
  await route.POST(makeReq(body));
  route.__resetIngestEventState(); // as if the retry hit a cold instance
  await route.POST(makeReq({ ...body, attempt: 1 }));

  assert.equal((await db.select().from(schema.storeEvents)).length, 1, "one delivery, one row — even across instances");
});

test("a deleted order is recorded as leaving", async () => {
  stub = stubStore([ORDER]);
  await route.POST(makeReq({ event: "order.created", id: 5001, uuid: "rec-0000-0000-0000-000000000004" }));
  stub = stubStore([]);
  await route.POST(makeReq({ event: "order.deleted", id: 5001, uuid: "rec-0000-0000-0000-000000000005" }));

  const events = await db.select().from(schema.storeEvents);
  assert.equal(events.length, 2);
  assert.ok(events.some((e) => e.event === "order.deleted"), "an order leaving belongs on the timeline too");
});

test("a registration is recorded against the new contact", async () => {
  stub = stubCustomers([CUSTOMER]);
  await route.POST(makeReq({ event: "customer.created", id: 88, uuid: "rec-0000-0000-0000-000000000006" }));

  const events = await db.select().from(schema.storeEvents);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "customer.created");
  assert.equal(events[0].customerKey, "new.reg@x.com");
});
