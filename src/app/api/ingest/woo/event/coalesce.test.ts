import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { NextRequest } from "next/server";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * order.* events must NOT be coalesced. WooCommerce fires new_order (typically
 * `pending`, before totals settle) then a status change to `processing`/
 * `completed` when payment lands. The old leading-edge coalesce processed the
 * FIRST event and dropped every same-id event for 3s — so the CRM stored the
 * unsettled `pending` state and dropped the settling paid one, permanently
 * under-counting revenue in the Webhooks-on / REST-sync-off config (2026-07-25
 * audit). Every order.* now pulls fresh; the settled/paid state wins.
 */

const SITE_KEY = "sk_site_test";

const order = (over: Record<string, unknown> = {}) => ({
  id: 7001,
  number: "7001",
  status: "pending",
  currency: "GBP",
  total: "90.00",
  total_tax: "15.00",
  date_created_gmt: "2026-07-10T10:00:00",
  date_modified_gmt: "2026-07-10T10:05:00",
  date_paid_gmt: null,
  billing: { email: "settle@x.com", first_name: "S", last_name: "B" },
  line_items: [{ id: 1, product_id: 700, name: "Serum", quantity: 1, subtotal: "75.00", total: "75.00" }],
  ...over,
});

let route: typeof import("./route");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

function makeReq(bodyObj: unknown): NextRequest {
  const url = `https://crm.test/api/ingest/woo/event?key=${SITE_KEY}`;
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bodyObj),
  }) as unknown as NextRequest;
}

const orderRow = async (id: number) => (await db.select().from(schema.wooOrders)).find((o) => o.id === id);

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  route = await import("./route");
  route.__setRecomputeOnEvent(false);
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  route.__resetIngestEventState();
  stub = installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [order()] } }]);
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
    chatWidgetKey: SITE_KEY,
  });
});

test("a re-fired order.* event pulls the settled (paid) state instead of being coalesced", async () => {
  await route.POST(makeReq({ event: "order.updated", id: 7001 }));
  assert.equal((await orderRow(7001))?.status, "pending", "first pull captured the unsettled state");

  // Payment settles moments later; the plugin re-fires order.updated (well within
  // the old 3s coalesce window). It MUST pull the now-`processing` order.
  stub.routes = [
    { match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [order({ status: "processing", date_paid_gmt: "2026-07-10T10:06:00" })] } },
  ];
  const res = await route.POST(makeReq({ event: "order.updated", id: 7001 }));
  const json = (await res.json()) as { coalesced?: boolean };

  assert.notEqual(json.coalesced, true, "the second event must not be coalesced");
  assert.equal((await orderRow(7001))?.status, "processing", "settled/paid state won (was dropped before)");
});
