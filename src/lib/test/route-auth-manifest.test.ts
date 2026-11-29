import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Route-auth manifest: every API route must carry a recognizable auth
 * mechanism, or be explicitly declared public below. This is a STATIC source
 * scan (no route imports — avoids the next/headers ALS problem), so it can't
 * prove a guard is *correct*, only that one is *present*: a sweep batch that
 * accidentally deletes a guard, or a new route that forgets one, fails CI here.
 *
 * When you add a legitimately-public route, add it to PUBLIC_ROUTES with a
 * one-line reason — that diff is the review trigger.
 */

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../app/api");

/** Session, key, cron and webhook-signature guards recognized by the scan.
 *
 * `getCurrentUser` is NOT here, deliberately. It reads the session and returns
 * null when there isn't one — a branch selector, not a denial. /api/push/vapid
 * called it and then served its payload to anonymous callers with
 * `Access-Control-Allow-Origin: *`, and this scan recorded the route as guarded
 * because the identifier appeared in the file. Every token below actually
 * REFUSES: it throws, or returns a 401/403 response the handler must return.
 *
 * `verifyJanusKey` is Janus's own door (/api/janus/mcp). It refuses: anything
 * but Janus's key makes it return false, and the route then answers 401 —
 * src/lib/janus/door.test.ts calls the route with no key, a wrong key and both
 * kinds of staff key and requires a 401 each time. */
const AUTH_TOKEN =
  /requireRole|guardRole|requireUser|requirePlatformAdmin|requireSiteKey|CRON_SECRET|secretsMatch|verifyStripeSignature|verifySuperSignature|authVoiceWebhook|verifyJanusKey/;

/** Routes that are anonymous BY DESIGN (charter: /login, /api/auth/*, public embeds). */
const PUBLIC_ROUTES = new Set([
  // VAPID PUBLIC key for the website's push snippet — public by construction
  // (it is the half of the keypair meant to be published) and CORS-open. It was
  // passing as "guarded" on a bare getCurrentUser call that never refuses
  // anyone; recorded here as what it is instead.
  "push/vapid",
  // Login/logout/MFA/password-reset + Google OAuth — the authentication surface itself.
  "auth/login",
  "auth/logout",
  "auth/mfa",
  "auth/forgot",
  "auth/reset",
  "auth/google/start",
  "auth/google/callback",
  // Public site tracking embed + its collectors (rate-limited, no PII reads).
  "track",
  "track/embed",
  "track/presence",
  "track/popups",
  // Web-push embed + subscribe/unsubscribe (token-authenticated per subscription).
  "push/embed",
  "push/subscribe",
  "push/unsubscribe",
  "push/sw.js",
  // Public chat widget (site-key checked inside via widget session tokens).
  "widget/embed",
  "widget/session",
  "widget/message",
  "widget/poll",
  // Landing-page form submits + email open/click/unsubscribe token endpoints.
  "public/landing/submit",
  "public/e/o/[token]",
  "public/e/c/[token]",
  "public/e/u/[token]",
  // Landing-image proxy: serves ONLY landing/<file> images (prefix-locked; docs
  // and backups in the same store 404 pre-fetch) so brand pages carry no vendor
  // CDN domain. Read-only GET, sandboxed against scripted SVGs (v0.5.175).
  "public/asset/[...path]",
]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.name === "route.ts") out.push(p);
  }
  return out;
}

const routes = walk(API_DIR).map((abs) => ({
  abs,
  rel: path.relative(API_DIR, path.dirname(abs)).split(path.sep).join("/"),
  src: fs.readFileSync(abs, "utf8"),
}));

test("manifest sanity: the API surface is non-trivial and public list is exact", () => {
  assert.ok(routes.length > 200, `expected 200+ routes, found ${routes.length}`);
  // Every PUBLIC_ROUTES entry must exist — a renamed/deleted route must be
  // removed here too, keeping the list honest.
  const known = new Set(routes.map((r) => r.rel));
  for (const pub of PUBLIC_ROUTES) {
    assert.ok(known.has(pub), `PUBLIC_ROUTES entry no longer exists: ${pub}`);
  }
});

test("every API route is guarded or explicitly public", () => {
  const unguarded = routes.filter((r) => !PUBLIC_ROUTES.has(r.rel) && !AUTH_TOKEN.test(r.src));
  assert.deepEqual(
    unguarded.map((r) => r.rel),
    [],
    `routes with no recognizable auth (add a guard, or declare public with a reason):\n  ${unguarded
      .map((r) => r.rel)
      .join("\n  ")}`,
  );
});

test("plugin gating is never mistaken for auth", () => {
  // A route may hide behind a plugin flag AND still needs a role/session guard.
  const pluginOnly = routes.filter(
    (r) => /guardPlugin\(|isPluginEnabled\(/.test(r.src) && !PUBLIC_ROUTES.has(r.rel) && !AUTH_TOKEN.test(r.src),
  );
  assert.deepEqual(
    pluginOnly.map((r) => r.rel),
    [],
    "plugin-gated routes missing a session/role guard",
  );
});
