import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * The signed app→store command channel (ADR 0026). A store write is refused
 * unless EVERY guard passes — the admin master-switch, a paired secret, an
 * admin-configured store URL, and a fresh VERIFIED (signed) check-in from a
 * Woo-active plugin at/above the feature version — and when it does fire it is
 * HMAC-signed over the exact raw body with the paired secret and POSTed to the
 * plugin's own REST route. It NEVER sends an unsigned write.
 *
 * Two properties here are security-critical, because the health handshake that
 * feeds this gate is authenticated only by the PUBLISHABLE site key that the
 * storefront embeds in its HTML — anyone can post to it:
 *   1. the command goes to the admin-configured store URL, never to whatever URL
 *      the check-in reported (else a site-key holder redirects our signed
 *      commands, capturing customer PII and answering with a phishing pay-link);
 *   2. only a signed check-in can arm or disarm the channel.
 */

const SECRET = "paired-push-secret";
const SITE = "https://shop.example.com";

let settings: typeof import("@/lib/settings");
let channel: typeof import("./channel");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  channel = await import("./channel");
});

after(async () => {
  restoreFetch();
  await teardownTestDb();
});

/** A verified (signed) check-in — the only kind that can arm the write channel. */
async function checkIn(over: Partial<{ at: string; version: string; woo: boolean; siteUrl: string }> = {}) {
  await settings.setWordpressStatus(
    {
      lastSeenAt: over.at ?? new Date().toISOString(),
      siteUrl: over.siteUrl ?? SITE,
      pluginVersion: over.version ?? "1.8.0",
      wooActive: over.woo ?? true,
    },
    true,
  );
}

/** Fully-capable environment: write enabled, paired, configured store URL, fresh
 * verified Woo-active check-in. Individual tests knock out one leg to prove it gates. */
async function makeCapable() {
  await settings.setWpWriteEnabled(true);
  await settings.mergeCredentials({ wordpressPushSecret: SECRET, chatWidgetKey: "sk_live", wooStoreUrl: SITE });
  await checkIn();
}

beforeEach(async () => {
  await resetTestDb();
  // Settings module-caches the blob across resetTestDb — explicitly clear.
  await settings.mergeCredentials({
    wordpressPushSecret: "",
    chatWidgetKey: "",
    wpWriteEnabled: false,
    wooStoreUrl: "",
  });
});

test("throws write_disabled when the master switch is off", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: SECRET, wooStoreUrl: SITE });
  await checkIn();
  await assert.rejects(
    () => channel.wpAction("create_order", "order", { a: 1 }, { minPluginVersion: "1.8.0" }),
    (e: unknown) => e instanceof channel.WpActionUnavailable && e.reason === "write_disabled",
  );
});

test("a READ-ONLY command still runs with the write master switch off", async () => {
  // The switch exists to stop the app CHANGING the store. Pricing changes
  // nothing, so gating it behind the switch left the feature dead in the normal
  // (writes-off) configuration — which is also the configuration in which an
  // operator most needs to know what an order would cost.
  await settings.mergeCredentials({ wordpressPushSecret: SECRET, chatWidgetKey: "sk_live", wooStoreUrl: SITE });
  await checkIn({ version: "1.12.0" });
  const stub: FetchStub = installFetchStub([
    { match: /\/wp-json\/derma-crm\/v1\/order\/price$/, reply: { json: { total: 12.5 } } },
  ]);

  const res = await channel.wpAction("price_order", "order/price", { items: [] }, {
    minPluginVersion: "1.12.0",
    mutates: false,
  });
  assert.equal(res.ok, true, "read-only command goes out with writes disabled");
  assert.equal(stub.calls.length, 1);
  // Every other guard still applies — this is not an unsigned back door.
  assert.match(stub.calls[0].headers["x-derma-signature"] ?? "", /^sha256=/, "still signed");

  // …and the same environment must still refuse an actual write.
  await assert.rejects(
    () => channel.wpAction("create_order", "order", { a: 1 }, { minPluginVersion: "1.8.0" }),
    (e: unknown) => e instanceof channel.WpActionUnavailable && e.reason === "write_disabled",
    "a mutating command is still gated",
  );
  restoreFetch();
});

test("a read-only command is still refused when the plugin is unpaired", async () => {
  // Unsigned traffic is never sent, mutating or not.
  await settings.mergeCredentials({ wooStoreUrl: SITE });
  await checkIn({ version: "1.12.0" });
  await assert.rejects(
    () => channel.wpAction("price_order", "order/price", {}, { minPluginVersion: "1.12.0", mutates: false }),
    (e: unknown) => e instanceof channel.WpActionUnavailable && e.reason === "unpaired",
  );
});

test("throws unpaired when no secret is stored (never sends an unsigned write)", async () => {
  await settings.setWpWriteEnabled(true);
  await settings.mergeCredentials({ wooStoreUrl: SITE });
  await checkIn();
  await assert.rejects(
    () => channel.wpAction("create_order", "order", { a: 1 }, { minPluginVersion: "1.8.0" }),
    (e: unknown) => e instanceof channel.WpActionUnavailable && e.reason === "unpaired",
  );
});

test("throws no_store_url when no store URL is configured (nothing trustworthy to command)", async () => {
  await makeCapable();
  await settings.mergeCredentials({ wooStoreUrl: "" });
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.available, false);
  assert.equal(check.reason, "no_store_url");
});

test("throws woo_inactive when WooCommerce is off on the store", async () => {
  await makeCapable();
  await checkIn({ woo: false });
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.available, false);
  assert.equal(check.reason, "woo_inactive");
});

test("throws stale when the last verified check-in is older than the freshness window", async () => {
  await makeCapable();
  await checkIn({ at: new Date(Date.now() - 120 * 60_000).toISOString() }); // 2h ago
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.reason, "stale");
});

test("throws outdated when the plugin predates the feature version", async () => {
  await makeCapable();
  await checkIn({ version: "1.7.1" });
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.reason, "outdated");
});

test("an UNSIGNED check-in can't arm the channel — only a verified one counts", async () => {
  await settings.setWpWriteEnabled(true);
  await settings.mergeCredentials({ wordpressPushSecret: SECRET, chatWidgetKey: "sk_live", wooStoreUrl: SITE });
  // Anyone holding the public site key can post this; it must not make the
  // channel look ready.
  await settings.setWordpressStatus(
    { lastSeenAt: new Date().toISOString(), siteUrl: SITE, pluginVersion: "9.9.9", wooActive: true },
    false,
  );
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.available, false);
  assert.equal(check.reason, "unverified");
});

test("an UNSIGNED check-in can't disarm an armed channel either", async () => {
  await makeCapable();
  // Spoofed "WooCommerce is gone" / stale ping from a site-key holder.
  await settings.setWordpressStatus(
    { lastSeenAt: new Date(Date.now() - 5 * 60 * 60_000).toISOString(), siteUrl: "https://evil.example", wooActive: false },
    false,
  );
  const check = await channel.checkWpTransport("1.8.0");
  assert.equal(check.available, true, "verified state survives an unsigned ping");
  assert.equal(check.siteUrl, SITE);
});

test("when fully capable: signs the raw body and POSTs to the plugin route", async () => {
  await makeCapable();
  let stub: FetchStub | null = null;
  stub = installFetchStub([
    { match: /\/wp-json\/derma-crm\/v1\/order$/, reply: { status: 200, json: { order_id: 4321, order_number: "4321", pay_url: `${SITE}/checkout/order-pay/4321` } } },
  ]);

  const payload = { draftId: 7, items: [{ product_id: 9, quantity: 2 }] };
  const res = await channel.wpAction("create_order", "order", payload, { minPluginVersion: "1.8.0" });

  assert.equal(res.ok, true);
  assert.equal((res.data as { order_id: number }).order_id, 4321);

  assert.equal(stub.calls.length, 1);
  const call = stub.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url, `${SITE}/wp-json/derma-crm/v1/order`);

  // The command is stamped with a send time (replay guard), so recompute the
  // expected signature from the ACTUAL sent body: HMAC-SHA256 over the DOMAIN-
  // TAGGED message (tag + raw body) with the paired secret — never the bare body.
  const rawSent = JSON.stringify(call.body);
  const expected =
    "sha256=" + createHmac("sha256", SECRET).update(`derma:create_order:v1:${rawSent}`).digest("hex");
  assert.equal(call.headers["x-derma-signature"], expected, "body (with send timestamp) is signed, domain-tagged");
  assert.equal(typeof (call.body as { _ts?: unknown })._ts, "number", "command carries a send timestamp for the replay guard");
  assert.equal(call.headers["x-derma-key"], "sk_live", "carries the site identity header");
});

test("commands go to the ADMIN-CONFIGURED store URL, never the URL the check-in reported", async () => {
  await makeCapable();
  // A site-key holder repoints the reported site URL at a server they control.
  // The signed command — which carries the customer's email and a signature valid
  // for the real store — must still go to the configured store.
  await checkIn({ siteUrl: "https://evil.example" });
  const stub = installFetchStub([
    { match: /\/wp-json\/derma-crm\/v1\/order$/, reply: { status: 200, json: { order_id: 1 } } },
  ]);

  await channel.wpAction("create_order", "order", { draftId: 1 }, { minPluginVersion: "1.8.0" });

  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].url, `${SITE}/wp-json/derma-crm/v1/order`);
  assert.ok(!stub.calls[0].url.includes("evil.example"), "never posts a signed write to a reported URL");
});
