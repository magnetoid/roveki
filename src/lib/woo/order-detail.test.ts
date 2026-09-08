import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";
import {
  normalizeOrderDetail,
  fetchOrderDetail,
  fetchOrderDetailSafe,
  type WooOrderFull,
  type WooOrderNote,
} from "./order-detail";

/**
 * Lazy order enrichment (read-only). The pure normalizer is the real logic —
 * variation extraction, refund breakdown, and a newest-first timeline — and the
 * fetch wrappers must stay GET-only (ADR 0007) and degrade to null (never throw)
 * when Woo is unconfigured or the live call fails.
 */

const ORDER: WooOrderFull = {
  id: 9001,
  number: "9001",
  status: "completed",
  currency: "GBP",
  customer_note: "Please leave at reception",
  transaction_id: "ch_abc123",
  payment_method_title: "Card (Stripe)",
  date_created_gmt: "2026-07-01T10:00:00",
  date_paid_gmt: "2026-07-01T10:05:00",
  date_completed_gmt: "2026-07-03T14:00:00",
  billing: {
    first_name: "Buyer",
    last_name: "One",
    company: "Acme Clinic",
    address_1: "1 High St",
    city: "London",
    postcode: "N1 1AA",
    country: "GB",
    email: "buyer.one@x.com",
    phone: "07123 456789",
  },
  shipping: {
    first_name: "Buyer",
    last_name: "One",
    address_1: "1 High St",
    city: "London",
    postcode: "N1 1AA",
    country: "GB",
  },
  line_items: [
    {
      id: 1,
      name: "Serum",
      sku: "SER-1",
      quantity: 2,
      price: 50,
      total: "100.00",
      meta_data: [
        { key: "pa_size", display_key: "Size", display_value: "Large" },
        { key: "_reduced_stock", display_key: "_reduced_stock", display_value: "2" }, // internal — filtered
        { key: "shade", display_key: "Shade", display_value: "<strong>Blue &amp; Gold</strong>" }, // HTML + entity
      ],
    },
    { id: 2, name: "Cream", sku: "CRM-9", quantity: 1, price: 20, total: "20.00" },
  ],
  fee_lines: [
    { name: "Gift wrap", total: "3.00" },
    { name: "Zero fee", total: "0.00" }, // filtered
  ],
  tax_lines: [
    { label: "VAT", tax_total: "20.00" },
    { label: "Zero", tax_total: "0.00" }, // filtered
  ],
  refunds: [{ id: 55, reason: "Damaged item", total: "-10.00", date_created_gmt: "2026-07-04T09:00:00" }],
};

const NOTES: WooOrderNote[] = [
  { id: 10, note: "Order status changed to Completed.", date_created_gmt: "2026-07-03T14:00:00", added_by_user: false, customer_note: false },
  { id: 11, note: "Called customer to confirm address.", date_created_gmt: "2026-07-02T11:00:00", added_by_user: true, customer_note: false },
  { id: 12, note: "Your order is on its way!", date_created_gmt: "2026-07-03T15:00:00", added_by_user: true, customer_note: true },
];

/* ------------------------- pure normalizer ---------------------------- */

test("normalizeOrderDetail: extracts variations, filtering internal keys and stripping HTML", () => {
  const v = normalizeOrderDetail(ORDER, []);
  const serum = v.items.find((i) => i.id === 1)!;
  assert.deepEqual(
    serum.variations,
    [
      { label: "Size", value: "Large" },
      { label: "Shade", value: "Blue & Gold" },
    ],
    "internal _keys dropped; HTML stripped; entities decoded",
  );
  assert.equal(serum.unitPrice, "50", "per-unit price surfaced");
  assert.equal(v.items.find((i) => i.id === 2)!.variations.length, 0, "no meta → no variations");
});

test("normalizeOrderDetail: refund breakdown is positive with reason + date", () => {
  const v = normalizeOrderDetail(ORDER, []);
  assert.equal(v.refunds.length, 1);
  assert.equal(v.refunds[0].amount, "10", "negative Woo refund total surfaced as a positive amount");
  assert.equal(v.refunds[0].reason, "Damaged item");
  assert.ok(v.refunds[0].date?.startsWith("2026-07-04"), "refund date normalized to ISO");
});

test("normalizeOrderDetail: fees and tax lines drop zero rows", () => {
  const v = normalizeOrderDetail(ORDER, []);
  assert.deepEqual(v.fees, [{ name: "Gift wrap", total: "3.00" }]);
  assert.deepEqual(v.taxLines, [{ label: "VAT", total: "20.00" }]);
});

test("normalizeOrderDetail: timeline merges lifecycle + notes, newest first, with kinds", () => {
  const v = normalizeOrderDetail(ORDER, NOTES);
  // Newest first: the customer note at 15:00 on the 3rd is the most recent event.
  assert.equal(v.timeline[0].kind, "customer");
  assert.equal(v.timeline[0].text, "Your order is on its way!");
  // Lifecycle events are present…
  const kinds = v.timeline.map((t) => t.kind);
  assert.ok(kinds.includes("created") && kinds.includes("paid") && kinds.includes("completed"));
  assert.ok(kinds.includes("staff") && kinds.includes("system"), "note authorship mapped to kind");
  // …and strictly ordered newest → oldest by ISO date.
  const dates = v.timeline.map((t) => t.date ?? "");
  assert.deepEqual([...dates].sort((a, b) => b.localeCompare(a)), dates, "sorted descending");
  assert.equal(v.timeline.at(-1)!.kind, "created", "order placed is the oldest entry");
});

test("normalizeOrderDetail: addresses parse; only billing carries email/phone", () => {
  const v = normalizeOrderDetail(ORDER, []);
  assert.equal(v.billing?.email, "buyer.one@x.com");
  assert.equal(v.billing?.phone, "07123 456789");
  assert.ok(v.billing?.lines.includes("Acme Clinic"));
  assert.equal(v.shipping?.email, undefined, "shipping has no email");
  assert.equal(v.customerNote, "Please leave at reception");
  assert.equal(v.paymentTitle, "Card (Stripe)");
  assert.equal(v.transactionId, "ch_abc123");
});

test("normalizeOrderDetail: an empty order yields empty collections, never throws", () => {
  const v = normalizeOrderDetail({ id: 1 }, []);
  assert.deepEqual(v.items, []);
  assert.deepEqual(v.refunds, []);
  assert.deepEqual(v.timeline, []);
  assert.equal(v.billing, null);
  assert.equal(v.customerNote, null);
});

/* --------------------- fetch wrappers (read-only) --------------------- */

let stub: FetchStub;
let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
});
after(() => {
  restoreFetch();
  return teardownTestDb();
});
beforeEach(resetTestDb);

async function configureWoo() {
  await settings.mergeCredentials({
    wooStoreUrl: "https://test-store.dev",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
}

test("fetchOrderDetail: issues only GETs (order + notes) and normalizes", async () => {
  await configureWoo();
  stub = installFetchStub([
    { match: /\/orders\/9001\/notes/, reply: { json: NOTES } },
    { match: /\/orders\?/, reply: { json: [ORDER] } },
  ]);

  const v = await fetchOrderDetail(9001);
  assert.ok(v.items.length === 2 && v.timeline.length > 0, "normalized from the live payloads");
  assert.ok(stub.calls.length >= 2, "hit the order + notes endpoints");
  for (const c of stub.calls) {
    assert.equal(c.method, "GET", `read-only: saw ${c.method} ${c.url}`);
  }
});

test("fetchOrderDetailSafe: null when Woo is unconfigured — no store traffic", async () => {
  // Explicitly clear creds: a write busts the settings module cache, which
  // survives resetTestDb and would otherwise leak a prior test's config.
  await settings.mergeCredentials({ wooStoreUrl: "", wooConsumerKey: "", wooConsumerSecret: "" });
  stub = installFetchStub([]); // any fetch would throw "unexpected"
  const v = await fetchOrderDetailSafe(9001);
  assert.equal(v, null, "graceful-off when not configured");
  assert.equal(stub.calls.length, 0, "never touched the store");
});

test("fetchOrderDetailSafe: null when the order can't be fetched (never throws)", async () => {
  await configureWoo();
  stub = installFetchStub([
    { match: /\/orders\/9001\/notes/, reply: { json: [] } },
    { match: /\/orders\?/, reply: { json: [] } }, // order missing → fetchOrderDetail throws → safe swallows
  ]);
  const v = await fetchOrderDetailSafe(9001);
  assert.equal(v, null, "a missing/failed order degrades to the DB-only view");
});
