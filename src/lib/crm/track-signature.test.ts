import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { WORDPRESS_PLUGIN_VERSION, renderPluginPhp } from "@/lib/connectors/wordpress-plugin";

/**
 * Signed tracking tokens (P1 backlog: /api/track was gated only by the
 * PUBLISHABLE site key). The WP plugin injects an hourly HMAC token
 * (window.__dermaCrmTrack), the embed echoes it as tt/ts, and the route
 * refuses unsigned events once the admin turns enforcement on. Enforcement
 * is graceful-off: default accepts everything (older plugins keep working),
 * and an unpaired workspace (no push secret) is never blocked.
 */

const SITE_KEY = "sk_track_test";

let track: typeof import("./track-signature");
let route: typeof import("@/app/api/track/route");
let settings: typeof import("@/lib/settings");
let getClient: typeof import("@/db").getClient;

before(async () => {
  await installTestDb();
  track = await import("./track-signature");
  route = await import("@/app/api/track/route");
  settings = await import("@/lib/settings");
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ chatWidgetKey: SITE_KEY });
});

function makeReq(body: Record<string, unknown>): Request {
  return new Request(`https://crm.test/api/track?key=${SITE_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const storedEvents = async () =>
  (await getClient().query(`SELECT type FROM tracking_events ORDER BY id`)).rows.map((r) => String(r.type));

/* ---------------- unit: token verification ---------------- */

test("verifyTrackToken: current and adjacent buckets pass, stale/forged fail, unpaired passes through", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret" });
  const cur = track.trackBucket();

  assert.equal(await track.verifyTrackToken(cur, track.signTrackBucket("shh-secret", cur)), "valid");
  assert.equal(await track.verifyTrackToken(cur - 1, track.signTrackBucket("shh-secret", cur - 1)), "valid", "previous hour tolerated");
  assert.equal(await track.verifyTrackToken(cur + 1, track.signTrackBucket("shh-secret", cur + 1)), "valid", "clock-ahead store tolerated");
  assert.equal(await track.verifyTrackToken(cur - 2, track.signTrackBucket("shh-secret", cur - 2)), "invalid", "stale bucket refused even with a correct sig");
  assert.equal(await track.verifyTrackToken(cur, "deadbeef"), "invalid", "forged sig refused");
  assert.equal(await track.verifyTrackToken(cur, track.signTrackBucket("wrong-secret", cur)), "invalid");
  assert.equal(await track.verifyTrackToken(undefined, undefined), "invalid", "missing token is invalid when paired");
});

test("verifyTrackToken: no paired secret → unpaired (nothing to sign with)", async () => {
  assert.equal(await track.verifyTrackToken(1, "x"), "unpaired");
});

/* ---------------- route: enforcement matrix ---------------- */

test("enforcement OFF (default): unsigned events still stored — older plugins keep working", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret" });
  const res = await route.POST(makeReq({ type: "pageview" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await storedEvents(), ["pageview"]);
});

test("enforcement ON: a validly signed event is stored", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret", trackRequireSignature: true });
  const cur = track.trackBucket();
  const res = await route.POST(makeReq({ type: "pageview", tt: cur, ts: track.signTrackBucket("shh-secret", cur) }));
  assert.equal(res.status, 200);
  assert.deepEqual(await storedEvents(), ["pageview"]);
});

test("enforcement ON: unsigned/forged events are refused with 403 and never stored", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret", trackRequireSignature: true });

  const unsigned = await route.POST(makeReq({ type: "pageview" }));
  assert.equal(unsigned.status, 403);

  const forged = await route.POST(makeReq({ type: "checkout", tt: track.trackBucket(), ts: "deadbeef" }));
  assert.equal(forged.status, 403);

  assert.deepEqual(await storedEvents(), [], "nothing landed in the timeline");
});

test("enforcement ON but unpaired: events pass (no secret exists to sign with)", async () => {
  await settings.mergeCredentials({ trackRequireSignature: true });
  const res = await route.POST(makeReq({ type: "pageview" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await storedEvents(), ["pageview"]);
});

test("enforcement ON: a batched events[] body with a valid top-level token stores all events", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret", trackRequireSignature: true });
  const cur = track.trackBucket();
  const res = await route.POST(
    makeReq({
      tt: cur,
      ts: track.signTrackBucket("shh-secret", cur),
      events: [{ type: "pageview" }, { type: "add_to_cart" }],
    }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await storedEvents(), ["pageview", "add_to_cart"]);
});

test("enforcement ON: a stale bucket (cur−2, e.g. hours-old cached page) is refused at the route", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret", trackRequireSignature: true });
  const stale = track.trackBucket() - 2;
  const res = await route.POST(makeReq({ type: "pageview", tt: stale, ts: track.signTrackBucket("shh-secret", stale) }));
  assert.equal(res.status, 403);
  assert.deepEqual(await storedEvents(), []);
});

test("clearing the WordPress pairing also drops enforcement (no silent fake-ON state)", async () => {
  await settings.mergeCredentials({ wordpressPushSecret: "shh-secret", trackRequireSignature: true });
  await settings.clearWordpressPushSecret();
  assert.equal(await settings.getTrackRequireSignature(), false, "toggle can't claim a protection that no longer exists");
});

/* ---------------- settings route ---------------- */

test("settings/tracking route fails closed without an authenticated admin", async () => {
  const settingsRoute = await import("@/app/api/settings/tracking/route");

  // Outside a real request scope cookies() itself throws → handleApiError tail.
  // The invariant that matters: no 2xx and no state change without an admin.
  const anon = await settingsRoute.GET();
  assert.ok(anon.status >= 400, `read gated (got ${anon.status})`);

  const post = await settingsRoute.POST(
    new Request("https://crm.test/api/settings/tracking", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requireSignature: true }),
    }),
  );
  assert.ok(post.status >= 400, `mutation gated (got ${post.status})`);
  assert.equal(await settings.getTrackRequireSignature(), false, "nothing changed without auth");
});

/* ---------------- plugin + embed characterization ---------------- */

test("plugin injects the hourly token, gated on the paired secret; embed forwards it", async () => {
  // Pin the invariant (semver-shaped), not the number — a hardcoded literal here
  // goes stale on every plugin bump (last: 1.7.1 → 1.8.0 for ADR-0026 create-order).
  assert.match(WORDPRESS_PLUGIN_VERSION, /^\d+\.\d+\.\d+$/);
  const php = renderPluginPhp({
    appUrl: "https://crm.test",
    siteKey: SITE_KEY,
    chat: true,
    tracking: true,
    push: false,
    webhooks: true,
    sync: true,
    version: WORDPRESS_PLUGIN_VERSION,
  });
  assert.match(php, /__dermaCrmTrack/, "token global injected");
  assert.match(php, /hash_hmac\('sha256', 'track:' \. \$tb, \$secret\)/, "HMAC over the hour bucket");
  assert.match(php, /get_option\('derma_crm_push_secret'/, "secret read server-side from the WP option");
  assert.ok(php.indexOf("__dermaCrmTrack") < php.indexOf("/api/track/embed"), "token injected before the embed loads");
  // Cache-proof refresh endpoint: page caches freeze the inline token, so the
  // plugin must expose an UNCACHEABLE admin-ajax token route for the embed.
  assert.match(php, /wp_ajax_nopriv_derma_crm_track_token/, "public ajax token endpoint registered");
  assert.match(php, /nocache_headers\(\);/, "token endpoint is uncacheable");

  const embed = await import("@/app/api/track/embed/route");
  const snippet = await (await embed.GET(new Request("https://crm.test/api/track/embed"))).text();
  assert.match(snippet, /__dermaCrmTrack/, "embed reads the token");
  assert.match(snippet, /data\.tt = Number\(TK\.tt\); data\.ts = TK\.ts;/, "embed forwards tt/ts on every event");
  assert.match(snippet, /admin-ajax\.php\?action=derma_crm_track_token/, "embed refreshes a stale token from admin-ajax");
  assert.match(snippet, /Math\.abs\(Number\(tk\.tt\) - tokenBucket\(\)\) <= 1/, "staleness check mirrors the server's ±1 window");
});
