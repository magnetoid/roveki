/**
 * Every URL this CRM hands to the store must be reachable BY the store.
 *
 * The plugin self-updater shipped broken in 1.4.0 and stayed broken through
 * 1.17.0 — thirteen releases. `/api/connectors/wordpress/plugin` was never in
 * the proxy's public list, so the update manifest advertised a `download_url`
 * that answered 401 to WordPress core. The CRM showed an update as available;
 * clicking it could never work; nothing failed on our side to say so. Live
 * stores sat on 1.13.0 while four releases of security and money fixes — an
 * order-received PII leak, a coupon-clearing overcharge — looked shipped.
 *
 * Eyeballing did not catch it because the plugin's OWN calls are literal
 * `DERMA_CRM_APP . '/api/…'` strings in the generated PHP, easy to scan and all
 * correctly listed. The download URL appears in neither the PHP nor the proxy —
 * it is minted by one route and consumed by WordPress core.
 *
 * So this enumerates the class from both sources of truth rather than from a
 * hand-written list: every literal path in the generated PHP, plus the URL the
 * manifest actually returns at runtime. A future route the plugin calls is
 * covered the moment it is called, with no test edit.
 */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { NextRequest } from "next/server";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { isPublicPath } from "@/lib/auth/public-paths";
import { renderPluginPhp, WORDPRESS_PLUGIN_VERSION } from "@/lib/connectors/wordpress-plugin";

const SITE_KEY = "sk_reach_test";
let update: typeof import("@/app/api/connectors/wordpress/update/route");
let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  update = await import("@/app/api/connectors/wordpress/update/route");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ chatWidgetKey: SITE_KEY });
});

/** The PHP the store actually runs. Every feature flag on, so a path that only
 * appears in an optional block is still enumerated. */
function pluginSource(): string {
  return renderPluginPhp({
    appUrl: "https://crm.test",
    siteKey: SITE_KEY,
    chat: true,
    tracking: true,
    push: true,
    webhooks: true,
    sync: true,
    storeHost: "shop.test",
    version: WORDPRESS_PLUGIN_VERSION,
  });
}

test("every endpoint the plugin's PHP calls is reachable without a session", () => {
  const php = pluginSource();
  const paths = [...php.matchAll(/DERMA_CRM_APP\s*\.\s*'(\/[^'?]+)/g)].map((m) => m[1]);
  assert.ok(paths.length >= 5, `expected the plugin to call several CRM endpoints, found ${paths.length}`);

  const blocked = [...new Set(paths)].filter((p) => !isPublicPath(p));
  assert.deepEqual(
    blocked,
    [],
    `the plugin calls these, but the session gate blocks them (they would 401 on the store):\n  ${blocked.join("\n  ")}`,
  );
});

test("the update manifest's download_url is reachable without a session", async () => {
  const req = new Request(
    `https://crm.test/api/connectors/wordpress/update?key=${SITE_KEY}`,
  ) as unknown as NextRequest;
  const res = await update.GET(req);
  assert.equal(res.status, 200);

  const body = (await res.json()) as { version: string; download_url: string };
  assert.equal(body.version, WORDPRESS_PLUGIN_VERSION);
  assert.ok(body.download_url, "manifest must advertise a download_url");

  // WordPress core fetches this with no cookies. If the session gate applies,
  // "Update now" fails on every store, silently, forever.
  const { pathname } = new URL(body.download_url, "https://crm.test");
  assert.ok(
    isPublicPath(pathname),
    `the manifest advertises ${pathname}, but the session gate blocks it — core would get a 401`,
  );
});

test("opening the download path did not open the rest of the connector surface", () => {
  // The fix is one path, not a prefix. `/api/connectors/...` is otherwise
  // admin-only, and a careless `underPath(pathname, "/api/connectors")` would
  // have handed the whole integration surface — including credential writes —
  // to anyone with the publishable site key.
  for (const guarded of [
    "/api/connectors",
    "/api/connectors/woo",
    "/api/connectors/omnisend",
    "/api/connectors/wordpress",
    "/api/connectors/wordpress/pair",
  ]) {
    assert.equal(isPublicPath(guarded), false, `${guarded} must still require a session`);
  }
  assert.equal(isPublicPath("/api/customers"), false);
  assert.equal(isPublicPath("/api/connectors/wordpress/plugin-secrets"), false);
});
