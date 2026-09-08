import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";
import { priceOrderWithStore, WP_PRICE_ORDER_MIN_PLUGIN_VERSION } from "./price-order";

/**
 * Asking the store what delivery actually costs for a customer's address.
 *
 * The reason this matters is money: before it existed, the operator picked from
 * the store's statically configured rates and that exact amount was relayed onto
 * the order — so choosing "Standard" for a customer in a surcharged zone charged
 * them the standard price and the shop absorbed the difference, silently. Only
 * WooCommerce knows which zone an address falls in.
 *
 * The response comes from a store whose plugin version we do not control and is
 * rendered straight into a picker the operator puts on a real order, so the
 * parsing is deliberately distrustful.
 */

const SITE = "https://shop.example.com";
const PRICE_ROUTE = /\/wp-json\/derma-crm\/v1\/order\/price$/;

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
  restoreFetch();
});

async function makeCapable() {
  await settings.mergeCredentials({ wordpressPushSecret: "s3cr3t", chatWidgetKey: "sk_live", wooStoreUrl: SITE });
  await settings.setWordpressStatus(
    { lastSeenAt: new Date().toISOString(), siteUrl: SITE, pluginVersion: WP_PRICE_ORDER_MIN_PLUGIN_VERSION, wooActive: true },
    true,
  );
}

const ITEMS = [{ productId: 9, quantity: 2 }];

function priceReply(extra: Record<string, unknown> = {}) {
  return {
    status: 200,
    json: {
      currency: "GBP",
      tax_enabled: true,
      prices_include_tax: true,
      goods: 100,
      discount: 0,
      delivery: 0,
      delivery_tax: 0,
      tax: 20,
      total: 100,
      coupon_applied: false,
      quantity_adjusted: false,
      ...extra,
    },
  };
}

test("store-rated delivery options come back with their own cost and tax", async () => {
  await makeCapable();
  installFetchStub([
    {
      match: PRICE_ROUTE,
      reply: priceReply({
        shipping_rated: true,
        shipping_options: [
          { id: "flat_rate:3", label: "Highlands & Islands", cost: 9.95, tax: 1.99 },
          { id: "free_shipping:5", label: "Free delivery", cost: 0, tax: 0 },
        ],
      }),
    },
  ]);
  const price = await priceOrderWithStore({ items: ITEMS, rateShipping: true, shippingAddress: { country: "GB", postcode: "IV1 1AA" } });
  assert.equal(price.shippingRated, true);
  assert.equal(price.shippingOptions.length, 2);
  assert.deepEqual(price.shippingOptions[0], { id: "flat_rate:3", label: "Highlands & Islands", cost: 9.95, tax: 1.99 });
  // Free delivery is a real option, not an absent one — cost 0 must survive.
  assert.equal(price.shippingOptions[1].cost, 0);
});

test("rating that RAN but found nothing is distinguishable from not asking", async () => {
  // "Your store ships nowhere near this address" is an answer the operator has
  // to act on. Collapsing it into the same empty list as "we didn't ask" would
  // let them create an order with no delivery and not know why.
  await makeCapable();
  installFetchStub([{ match: PRICE_ROUTE, reply: priceReply({ shipping_rated: true, shipping_options: [] }) }]);
  const price = await priceOrderWithStore({ items: ITEMS, rateShipping: true });
  assert.equal(price.shippingRated, true);
  assert.deepEqual(price.shippingOptions, []);
});

test("a store that never rated reports shippingRated false", async () => {
  await makeCapable();
  installFetchStub([{ match: PRICE_ROUTE, reply: priceReply() }]);
  const price = await priceOrderWithStore({ items: ITEMS });
  assert.equal(price.shippingRated, false);
  assert.deepEqual(price.shippingOptions, []);
});

test("malformed options are dropped, not rendered", async () => {
  // This list is put in front of an operator who will attach one to a real
  // order. A missing label is unexplainable to the customer on their invoice; a
  // non-numeric cost becomes NaN and would poison the total; a negative cost is
  // not a delivery charge.
  await makeCapable();
  installFetchStub([
    {
      match: PRICE_ROUTE,
      reply: priceReply({
        shipping_rated: true,
        shipping_options: [
          { id: "ok:1", label: "Standard", cost: 4.95, tax: 0.99 },
          { id: "no_label:2", label: "   ", cost: 5 },
          { id: "", label: "No id", cost: 5 },
          { id: "bad_cost:3", label: "Broken", cost: "not a number" },
          { id: "negative:4", label: "Negative", cost: -3 },
          "not an object",
          null,
        ],
      }),
    },
  ]);
  const price = await priceOrderWithStore({ items: ITEMS, rateShipping: true });
  assert.deepEqual(
    price.shippingOptions.map((o) => o.id),
    ["ok:1"],
    "only the well-formed option survives",
  );
});

test("a non-array shipping_options is ignored rather than thrown on", async () => {
  await makeCapable();
  installFetchStub([{ match: PRICE_ROUTE, reply: priceReply({ shipping_options: { flat_rate: 5 } }) }]);
  const price = await priceOrderWithStore({ items: ITEMS, rateShipping: true });
  assert.deepEqual(price.shippingOptions, []);
});

test("rate_shipping is sent ONLY when asked for", async () => {
  await makeCapable();
  const stub = installFetchStub([{ match: PRICE_ROUTE, reply: priceReply() }]);
  await priceOrderWithStore({ items: ITEMS });
  const off = stub.calls[0].body as Record<string, unknown>;
  assert.equal(off.rate_shipping, undefined, "rating is not requested by default");

  restoreFetch();
  const stub2 = installFetchStub([{ match: PRICE_ROUTE, reply: priceReply() }]);
  await priceOrderWithStore({ items: ITEMS, rateShipping: true });
  const on = stub2.calls[0].body as Record<string, unknown>;
  assert.equal(on.rate_shipping, true);
});

test("an absurdly long label is truncated before it reaches the order", async () => {
  await makeCapable();
  installFetchStub([
    {
      match: PRICE_ROUTE,
      reply: priceReply({ shipping_rated: true, shipping_options: [{ id: "x:1", label: "L".repeat(500), cost: 1 }] }),
    },
  ]);
  const price = await priceOrderWithStore({ items: ITEMS, rateShipping: true });
  assert.equal(price.shippingOptions[0].label.length, 120);
});
