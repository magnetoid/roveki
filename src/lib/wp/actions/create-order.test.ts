import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";
import type { DraftView } from "@/lib/crm/order-drafts";
import { buildCreateOrderPayload, createWooOrderFromDraft, WP_CREATE_ORDER_MIN_PLUGIN_VERSION } from "./create-order";
import { WpActionUnavailable } from "./channel";

/**
 * The create_order mapper: draft → store command. Only catalogue (product-id)
 * lines are sent — never a price — and the store's returned order id / pay-link
 * come back to the app. Custom lines are dropped (the store owns pricing).
 */

const SITE = "https://shop.example.com";

function draft(overrides: Partial<DraftView> = {}): DraftView {
  return {
    id: 42,
    status: "draft",
    customerKey: "buyer@x.com",
    customerName: "Buyer X",
    companyName: null,
    dealId: null,
    currency: "GBP",
    couponCode: "SAVE10",
    shippingLabel: null,
    shippingAmount: null,
    shippingAddress: null,
    note: null,
    customerNote: "Leave at reception",
    wooOrderId: null,
    payUrl: null,
    ownerId: null,
    createdBy: 1,
    createdAt: null,
    updatedAt: null,
    sentAt: null,
    itemCount: 2,
    goodsTotal: 30,
    total: 30,
    items: [
      { id: 1, productId: 9, variationId: null, name: "Serum", sku: "SER", quantity: 2, unitAmount: "10.00", lineTotal: 20 },
      { id: 2, productId: null, variationId: null, name: "Custom fee", sku: null, quantity: 1, unitAmount: "10.00", lineTotal: 10 },
    ],
    ...overrides,
  };
}

test("buildCreateOrderPayload sends product-id lines only, with email/coupon/note (no prices)", () => {
  const p = buildCreateOrderPayload(draft());
  assert.equal(p.draftId, 42);
  assert.equal(p.email, "buyer@x.com");
  assert.equal(p.coupon, "SAVE10");
  assert.equal(p.customer_note, "Leave at reception");
  assert.deepEqual(p.items, [{ product_id: 9, quantity: 2 }], "custom (no product id) line dropped");
  // Never leak an app-chosen price into the store command.
  assert.ok(!JSON.stringify(p).includes("unitAmount"));
  assert.ok(!JSON.stringify(p.items).includes("price"));
});

test("buildCreateOrderPayload passes a variation id through when present", () => {
  const p = buildCreateOrderPayload(
    draft({ items: [{ id: 1, productId: 9, variationId: 55, name: "Serum L", sku: null, quantity: 1, unitAmount: null, lineTotal: 0 }] }),
  );
  assert.deepEqual(p.items, [{ product_id: 9, variation_id: 55, quantity: 1 }]);
});

test("buildCreateOrderPayload defaults status to 'pending' and passes a chosen status", () => {
  assert.equal(buildCreateOrderPayload(draft()).status, "pending");
  assert.equal(buildCreateOrderPayload(draft(), "processing").status, "processing");
});

test("buildCreateOrderPayload sends the delivery line the operator chose", () => {
  // The store can't rate shipping for a REST-created order, so this line is the
  // ONLY way the customer's pay-link includes delivery.
  const p = buildCreateOrderPayload(draft({ shippingLabel: "Standard delivery", shippingAmount: "4.95" }));
  assert.deepEqual(p.shipping_line, { label: "Standard delivery", cost: "4.95" });
});

test("buildCreateOrderPayload sends NO delivery line when the quote has none", () => {
  assert.equal(buildCreateOrderPayload(draft()).shipping_line, null);
  // Half a line is never sent — an amount with no label is unexplainable on the
  // customer's order, and a label with no amount is a charge we can't name.
  assert.equal(buildCreateOrderPayload(draft({ shippingAmount: "4.95" })).shipping_line, null);
  assert.equal(buildCreateOrderPayload(draft({ shippingLabel: "Standard" })).shipping_line, null);
});

test("buildCreateOrderPayload passes the customer address as billing AND shipping", () => {
  // Both, so the order is complete and tax is computed against the customer
  // rather than the store's base address.
  const addr = { address_1: "1 High St", city: "London", postcode: "SW1A 1AA", country: "GB" };
  const p = buildCreateOrderPayload(draft({ shippingAddress: addr })) as Record<string, unknown>;
  assert.deepEqual(p.billing, addr);
  assert.deepEqual(p.shipping, addr);
  // Absent address → the keys aren't sent at all, so the store keeps its own.
  const bare = buildCreateOrderPayload(draft()) as Record<string, unknown>;
  assert.ok(!("billing" in bare) && !("shipping" in bare));
});

let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
});

after(async () => {
  restoreFetch();
  await teardownTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ wordpressPushSecret: "", wpWriteEnabled: false });
});

async function makeCapable() {
  await settings.setWpWriteEnabled(true);
  await settings.mergeCredentials({ wordpressPushSecret: "s3cr3t", chatWidgetKey: "sk_live", wooStoreUrl: SITE });
  await settings.setWordpressStatus(
    // Derived, not hardcoded: pinning a literal here goes stale the moment the
    // feature's minimum moves, and every test in this file then fails as
    // "outdated" for a reason that has nothing to do with what it is testing.
    { lastSeenAt: new Date().toISOString(), siteUrl: SITE, pluginVersion: WP_CREATE_ORDER_MIN_PLUGIN_VERSION, wooActive: true },
    true, // verified (signed) check-in — the only kind that arms the channel
  );
}

test("createWooOrderFromDraft returns the store order id + pay-link on success", async () => {
  await makeCapable();
  installFetchStub([
    { match: /\/wp-json\/derma-crm\/v1\/order$/, reply: { status: 200, json: { order_id: 8899, order_number: "8899", pay_url: `${SITE}/pay/8899` } } },
  ]);
  // Catalogue-only draft (mixed drafts are refused — see has_custom_lines).
  const catalogueOnly = draft({
    items: [{ id: 1, productId: 9, variationId: null, name: "Serum", sku: "SER", quantity: 2, unitAmount: "10.00", lineTotal: 20 }],
  });
  const created = await createWooOrderFromDraft(catalogueOnly);
  assert.equal(created.orderId, 8899);
  assert.equal(created.payUrl, `${SITE}/pay/8899`);
  assert.equal(created.reused, false);
});

test("createWooOrderFromDraft throws has_custom_lines for a MIXED draft (no silent undercharge)", async () => {
  await makeCapable();
  // Catalogue line + a custom line: must refuse rather than silently drop the
  // custom line and create a pay-link that undercharges vs the quote.
  await assert.rejects(
    () => createWooOrderFromDraft(draft()),
    (e: unknown) => e instanceof WpActionUnavailable && e.reason === "has_custom_lines",
  );
});

test("createWooOrderFromDraft throws has_custom_lines for an all-custom draft", async () => {
  await makeCapable();
  const custom = draft({ items: [{ id: 1, productId: null, variationId: null, name: "Custom only", sku: null, quantity: 1, unitAmount: "5", lineTotal: 5 }] });
  await assert.rejects(
    () => createWooOrderFromDraft(custom),
    (e: unknown) => e instanceof WpActionUnavailable && e.reason === "has_custom_lines",
  );
});

test("createWooOrderFromDraft throws no_catalogue_items when the draft has NO lines at all", async () => {
  await makeCapable();
  const empty = draft({ items: [] });
  await assert.rejects(
    () => createWooOrderFromDraft(empty),
    (e: unknown) => e instanceof WpActionUnavailable && e.reason === "no_catalogue_items",
  );
});

const catalogueOnly = () =>
  draft({ items: [{ id: 1, productId: 9, variationId: null, name: "Serum", sku: "SER", quantity: 2, unitAmount: "10.00", lineTotal: 20 }] });

test("a store 5xx is AMBIGUOUS — the order may exist, so the caller must not retry blindly", async () => {
  await makeCapable();
  installFetchStub([{ match: /\/order$/, reply: { status: 500, json: { message: "fatal" } } }]);
  await assert.rejects(
    () => createWooOrderFromDraft(catalogueOnly()),
    (e: unknown) => e instanceof WpActionUnavailable && e.reason === "store_ambiguous",
  );
});

test("a store 4xx is an explicit REJECTION — nothing was created, so a retry is safe", async () => {
  await makeCapable();
  installFetchStub([{ match: /\/order$/, reply: { status: 409, json: { message: "Product 9 is no longer available" } } }]);
  await assert.rejects(
    () => createWooOrderFromDraft(catalogueOnly()),
    (e: unknown) => e instanceof WpActionUnavailable && e.reason === "store_rejected",
  );
});

test("a pay-link on a foreign origin is dropped, never handed to staff to forward", async () => {
  await makeCapable();
  installFetchStub([
    { match: /\/order$/, reply: { status: 200, json: { order_id: 5, pay_url: "https://evil.example/pay/5" } } },
  ]);
  const created = await createWooOrderFromDraft(catalogueOnly());
  assert.equal(created.orderId, 5, "the order itself is still linked");
  assert.equal(created.payUrl, null, "off-origin pay-link refused");
  assert.equal(created.payUrlRejected, true);
});
