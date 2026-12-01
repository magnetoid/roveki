import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE PLUGINS PAGE MUST BE ABLE TO SAY "NOT CONFIGURED".
 *
 * `listPluginViews()` used to open with `let configured = true` and override it
 * for six of the twelve plugins. The other six could not report anything but
 * green, and four of them were not merely unconfigured but unusable in that
 * state: Campaigns and Automation with no sender, Landing pages with no public
 * URL, Tracking with no site key (without which /api/track answers 503).
 *
 * This is the shape this codebase keeps finding: absence read as health. So the
 * test is written the way that class demands — not "does plugin X check its
 * key", one assertion per plugin, which is the hand-enumeration that has shipped
 * incomplete before. Instead it iterates the registry itself and asserts the
 * outcome: on a workspace with nothing configured, the ONLY plugins allowed to
 * claim readiness are the ones that declare they need no configuration.
 *
 * A plugin added later without a readiness entry fails the typecheck (the map is
 * keyed by PluginId). One added WITH an entry that cannot return false fails
 * here. Both directions are covered: the second test configures each dependency
 * and requires the badge to flip, so "always false" is not a way to pass.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let plugins: typeof import("./plugins");

/** Plugins that legitimately need nothing — kept in step by the first test. */
const NO_CONFIG_NEEDED = ["deals", "commerce", "winback", "notes", "companies", "dedup", "ai-insights"];

before(async () => {
  ({ pg } = await installTestDb());
  plugins = await import("./plugins");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // resetTestDb truncates the settings row but cannot reach the settings
  // module's in-process cache, which holds a read for 60s — long enough to
  // outlive the whole file. An empty merge is a no-op write whose only effect
  // is `cache = null`, so each test starts from a genuinely blank workspace
  // instead of inheriting the previous one's credentials.
  await bustSettingsCache();
  delete process.env.APP_URL;
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.NOTIFY_FROM;
});

async function bustSettingsCache() {
  const settings = await import("@/lib/settings");
  await settings.mergeCredentials({});
}

/** Write credentials into the settings blob. The merge happens in SQL, and the
 * write clears the read cache, so this is safe straight after a truncate. */
async function setCredentials(patch: Record<string, string>) {
  const settings = await import("@/lib/settings");
  await settings.mergeCredentials(patch);
}

test("with nothing configured, only the plugins that need nothing report configured", async () => {
  const views = await plugins.listPluginViews();

  assert.equal(views.length, plugins.PLUGINS.length, "every registered plugin must get a view");

  const green = views.filter((v) => v.configured).map((v) => v.id).sort();
  assert.deepEqual(
    green,
    [...NO_CONFIG_NEEDED].sort(),
    "on an unconfigured workspace these plugins claimed to be ready. Either they have a " +
      "precondition that is not being checked, or they genuinely need nothing and should " +
      "declare `needs: \"nothing\"` in READINESS (and be listed in NO_CONFIG_NEEDED here)",
  );
});

test("a plugin that needs nothing carries no misleading detail", async () => {
  const views = await plugins.listPluginViews();
  for (const id of NO_CONFIG_NEEDED) {
    const v = views.find((x) => x.id === id);
    assert.ok(v, `${id} missing from the views`);
    assert.equal(v.configured, true);
    assert.equal(v.detail, null, `${id} should not claim a configuration detail it does not have`);
  }
});

test("campaigns and automation go green on EITHER sender, not one particular one", async () => {
  // The trap: testing SMTP alone would report "not configured" for a workspace
  // that sends perfectly well over Resend. Each leg is checked on its own.
  const marketing = () =>
    plugins.listPluginViews().then((v) => v.filter((x) => x.id === "campaigns" || x.id === "automation"));

  for (const both of await marketing()) {
    assert.equal(both.configured, false, `${both.id} claimed a sender with none configured`);
  }

  // Leg 1: Resend.
  await setCredentials({ resendApiKey: "re_test", resendFrom: "hello@example.com" });
  for (const v of await marketing()) {
    assert.equal(v.configured, true, `${v.id} did not accept Resend as a sender`);
    assert.match(v.detail ?? "", /Email/);
  }

  // Leg 2: SMTP only.
  await resetTestDb();
  await bustSettingsCache();
  await setCredentials({ smtpHost: "smtp.example.com", smtpUser: "u", smtpPassword: "p" });
  for (const v of await marketing()) {
    assert.equal(v.configured, true, `${v.id} did not accept SMTP as a sender`);
  }

  // Leg 3: SMS only, no email at all — still a deliverable channel.
  await resetTestDb();
  await bustSettingsCache();
  await setCredentials({ twilioAccountSid: "AC123", twilioAuthToken: "tok", twilioSmsFrom: "+447700900000" });
  for (const v of await marketing()) {
    assert.equal(v.configured, true, `${v.id} did not accept Twilio as a sender`);
    assert.match(v.detail ?? "", /SMS/);
  }
});

test("tracking needs the site key, and says whether the snippet is actually live", async () => {
  const tracking = () => plugins.listPluginViews().then((v) => v.find((x) => x.id === "tracking"));

  assert.equal((await tracking())?.configured, false, "tracking claimed readiness with no site key");

  await setCredentials({ chatWidgetKey: "pk_site_123" });
  const keyed = await tracking();
  assert.equal(keyed?.configured, true);
  assert.match(
    keyed?.detail ?? "",
    /not detected/,
    "with a key but no snippet traffic the detail must not imply the snippet is running",
  );

  // A landing-page event is written server-side with NO visitor_id: it must not
  // be mistaken for the snippet reporting from a browser.
  await pg.query(`INSERT INTO tracking_events (type, created_at) VALUES ('landing_view', now())`);
  assert.match(
    (await tracking())?.detail ?? "",
    /not detected/,
    "our own server-side event was counted as snippet traffic",
  );

  await pg.query(
    `INSERT INTO tracking_events (type, visitor_id, created_at) VALUES ('page_view', 'vid_abc', now())`,
  );
  assert.match((await tracking())?.detail ?? "", /Snippet live/, "real snippet traffic was not detected");
});

test("landing pages need somewhere to publish", async () => {
  const landing = () => plugins.listPluginViews().then((v) => v.find((x) => x.id === "landing-pages"));

  assert.equal((await landing())?.configured, false, "claimed readiness with no public URL");

  process.env.APP_URL = "https://crm.example.com";
  const live = await landing();
  assert.equal(live?.configured, true);
  assert.match(live?.detail ?? "", /crm\.example\.com/);
});

test("readiness is driven by the registry, so a new plugin cannot skip it", async () => {
  // The typecheck enforces this (READINESS is Record<PluginId, Readiness>), but
  // only while the map keeps that type. If someone widens it to
  // Record<string, ...> the compiler stops caring and this is the backstop.
  const views = await plugins.listPluginViews();
  const ids = views.map((v) => v.id).sort();
  assert.deepEqual(ids, plugins.PLUGINS.map((p) => p.id).sort());
  assert.ok(views.length >= 12, `expected the full registry, saw ${views.length}`);
});

test("dynamic newsletters needs a store, and a Medusa store also needs the shop link pattern", async () => {
  const dn = () => plugins.listPluginViews().then((v) => v.find((x) => x.id === "dynamic-newsletters"));

  assert.equal((await dn())?.configured, false, "claimed readiness with no store to pick books from");

  // WooCommerce products carry their own permalink, so no pattern is needed.
  await setCredentials({ wooStoreUrl: "https://shop.example", wooConsumerKey: "ck", wooConsumerSecret: "cs" });
  assert.equal((await dn())?.configured, true, "a Woo store needs nothing more");

  // Medusa gives a handle, not a page: without the pattern no book has a link.
  await resetTestDb();
  await bustSettingsCache();
  await setCredentials({ medusaStoreUrl: "https://medusa.example", medusaApiKey: "sk" });
  assert.equal((await dn())?.configured, false, "Medusa without a link pattern can't link a book");

  await setCredentials({ dnShopLinkPattern: "https://shop.example.com/products/{handle}" });
  const ready = await dn();
  assert.equal(ready?.configured, true);
  assert.match(ready?.detail ?? "", /shop\.example\.com/);
});
