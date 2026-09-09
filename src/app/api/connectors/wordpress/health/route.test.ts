// → src/app/api/connectors/wordpress/health/route.test.ts (WordPress push connector — Phase 0)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Time-boxed pairing (ADR 0026 hardening): the plugin's health handshake mints +
 * returns the HMAC push secret exactly once — but ONLY while an admin-opened
 * pairing window is open. Outside a window with no secret it hands back nothing,
 * so a public-site-key holder can't grab the write-capable secret at will.
 */

const SITE_KEY = "sk_health_test";
let health: typeof import("./route");
let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  health = await import("./route");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ chatWidgetKey: SITE_KEY });
});

function healthReq(over: Record<string, unknown> = {}): NextRequest {
  return new Request(`https://crm.test/api/connectors/wordpress/health?key=${SITE_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ site: "https://shop.test", wp_version: "6.5", plugin_version: "1.5.0", woo: true, ...over }),
  }) as unknown as NextRequest;
}

/** A check-in signed with the paired secret — what only the real plugin can send. */
function signedReq(secret: string, payload: Record<string, unknown>): NextRequest {
  const body = JSON.stringify(payload);
  const sig = "sha256=" + createHmac("sha256", secret).update(`roveki:health:v1:${body}`).digest("hex");
  return new Request(`https://crm.test/api/connectors/wordpress/health?key=${SITE_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-roveki-signature": sig },
    body,
  }) as unknown as NextRequest;
}

test("provisionWordpressPushSecret: no mint without an open window; fresh once inside it", async () => {
  // Closed window (default) → nothing handed out, nothing stored.
  const none = await settings.provisionWordpressPushSecret();
  assert.equal(none.fresh, false);
  assert.equal(none.secret, "", "no secret minted outside a pairing window");
  assert.equal(await settings.getWordpressPushSecret(), null, "and nothing persisted");

  // Admin opens a window → the next provision mints + hands over.
  await settings.openWordpressPairingWindow();
  const a = await settings.provisionWordpressPushSecret();
  assert.equal(a.fresh, true);
  assert.match(a.secret, /^[0-9a-f]{64}$/, "32 random bytes as hex");
  assert.equal(await settings.getWordpressPushSecret(), a.secret);

  // Stable once provisioned (never re-exposed), even with the window still open.
  const b = await settings.provisionWordpressPushSecret();
  assert.equal(b.fresh, false, "already provisioned → not fresh");
  assert.equal(b.secret, a.secret, "same stored secret");

  // Minting CONSUMES the window — it is a one-shot invitation, not a ten-minute
  // period anyone holding the public site key can keep trying to win. Re-pairing
  // therefore needs a fresh window (which is exactly what the Pair action opens).
  await settings.clearWordpressPushSecret();
  assert.equal(await settings.getWordpressPushSecret(), null);
  const c = await settings.provisionWordpressPushSecret();
  assert.equal(c.fresh, false, "the window closed when the first secret was minted");
  assert.equal(await settings.getWordpressPushSecret(), null, "nothing minted without a new window");

  await settings.openWordpressPairingWindow();
  const d = await settings.provisionWordpressPushSecret({ site: "https://shop.test", ip: "203.0.113.9" });
  assert.equal(d.fresh, true);
  assert.notEqual(d.secret, a.secret, "a new window mints a new secret");
  const state = await settings.getWordpressPairingState();
  assert.equal(state.pairedFrom, "https://shop.test", "records the self-reported site");
  assert.equal(state.pairedIp, "203.0.113.9", "and the OBSERVED ip, which the claimant can't choose");
  assert.equal(state.windowOpenUntil, null, "window closed by the mint");
});

test("only ONE of two overlapping handshakes can mint — the claim is atomic", async () => {
  // A check-then-write let both pass the check and both mint, leaving the plugin
  // holding one secret while we stored the other: every later signed check-in
  // then fails, so the write channel can never arm while we report "paired".
  await settings.openWordpressPairingWindow();
  const [x, y] = await Promise.all([
    settings.provisionWordpressPushSecret({ site: "https://shop.test" }),
    settings.provisionWordpressPushSecret({ site: "https://shop.test" }),
  ]);
  const freshCount = [x, y].filter((r) => r.fresh).length;
  assert.equal(freshCount, 1, "exactly one caller wins the mint");
  const stored = await settings.getWordpressPushSecret();
  const winner = x.fresh ? x : y;
  assert.equal(stored, winner.secret, "what we stored is what the winner was handed");
});

test("only a SIGNED check-in can arm or disarm the store-write channel", async () => {
  await settings.openWordpressPairingWindow();
  const paired = await settings.provisionWordpressPushSecret({ site: "https://shop.test" });

  // Unsigned ping (anyone with the public site key can send this): records
  // liveness, but must not produce the verified state the write gate reads.
  await health.POST(healthReq());
  const afterUnsigned = await settings.getWordpressVerified();
  assert.equal(afterUnsigned.at, null, "unsigned check-in is never verified");

  // Correctly-signed ping (only the paired plugin can produce it).
  const signed = signedReq(paired.secret, { site: "https://shop.test", plugin_version: "1.10.0", woo: true });
  await health.POST(signed);
  const afterSigned = await settings.getWordpressVerified();
  assert.ok(afterSigned.at, "signed check-in sets the verified state");
  assert.equal(afterSigned.pluginVersion, "1.10.0");
  assert.equal(afterSigned.wooActive, true);

  // A later unsigned ping — here a spoof claiming Woo is gone, which would switch
  // the write feature off for everyone — must not touch the verified state.
  await health.POST(healthReq({ woo: false, site: "https://evil.example" }));
  const afterSpoof = await settings.getWordpressVerified();
  assert.equal(afterSpoof.at, afterSigned.at, "unsigned ping can't revoke verification");
  assert.equal(afterSpoof.wooActive, true, "unsigned ping can't disarm the channel");

  // ...and it must not be able to do so by RACING either: an unsigned ping
  // interleaved with the signed one previously rewrote the whole status object
  // from a cached read, carrying a stale verified block forward (or dropping it).
  await Promise.all([
    health.POST(healthReq({ woo: false, site: "https://evil.example" })),
    health.POST(signedReq(paired.secret, { site: "https://shop.test", plugin_version: "1.10.0", woo: true })),
    health.POST(healthReq({ woo: false })),
  ]);
  const afterRace = await settings.getWordpressVerified();
  assert.ok(afterRace.at, "verification survives an interleaved unsigned ping");
  assert.equal(afterRace.wooActive, true);
  assert.equal(afterRace.pluginVersion, "1.10.0");
});

test("health handshake hands over the secret only inside a window, once", async () => {
  // No window → the handshake works but hands over NO secret.
  const r0 = await health.POST(healthReq());
  const j0 = (await r0.json()) as { ok: boolean; push_secret?: string };
  assert.equal(j0.ok, true);
  assert.equal(j0.push_secret, undefined, "no secret handed out outside a pairing window");

  // Admin opens a window → the first handshake mints + hands over.
  await settings.openWordpressPairingWindow();
  const r1 = await health.POST(healthReq());
  const j1 = (await r1.json()) as { push_secret?: string };
  assert.match(j1.push_secret ?? "", /^[0-9a-f]{64}$/, "first handshake in the window hands over the secret");

  const r2 = await health.POST(healthReq());
  const j2 = (await r2.json()) as { push_secret?: string };
  assert.equal(j2.push_secret, undefined, "later handshakes never re-expose it");

  // The stored secret persists (what the plugin keeps in its WP option).
  assert.equal(await settings.getWordpressPushSecret(), j1.push_secret);
});

test("health handshake still requires the site key", async () => {
  const bad = new Request("https://crm.test/api/connectors/wordpress/health", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ site: "https://shop.test" }),
  }) as unknown as NextRequest;
  const res = await health.POST(bad);
  assert.equal(res.status, 401);
});
