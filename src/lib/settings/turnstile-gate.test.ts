import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Turnstile is gated to production. A Cloudflare Turnstile site key is locked to
 * an explicit hostname allowlist that never includes a preview deploy's
 * ephemeral `*.vercel.app` host, so on preview the widget loops the challenge
 * forever and the server check fails closed — locking the team out of their own
 * preview. Even with BOTH keys saved, `configured` must be false on a Vercel
 * preview/development target and true only in production (or off-Vercel, i.e.
 * local/tests where `VERCEL_ENV` is unset). See getTurnstileConfig.
 */

let settings: typeof import("@/lib/settings");
const ORIGINAL_VERCEL_ENV = process.env.VERCEL_ENV;

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
});

beforeEach(async () => {
  await resetTestDb();
  // Both keys present — the only variable under test is the deploy target.
  await settings.mergeCredentials({
    turnstileSiteKey: "0x_site_key",
    turnstileSecretKey: "0x_secret_key",
  });
});

after(async () => {
  if (ORIGINAL_VERCEL_ENV === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = ORIGINAL_VERCEL_ENV;
  await teardownTestDb();
});

test("both keys set + production target → configured", async () => {
  process.env.VERCEL_ENV = "production";
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, true);
  assert.equal(cfg.siteKey, "0x_site_key");
});

test("both keys set + preview target → NOT configured (graceful-off)", async () => {
  process.env.VERCEL_ENV = "preview";
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, false);
});

test("both keys set + development target → NOT configured", async () => {
  process.env.VERCEL_ENV = "development";
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, false);
});

test("both keys set + no VERCEL_ENV (local/test) → configured (unchanged)", async () => {
  delete process.env.VERCEL_ENV;
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, true);
});
