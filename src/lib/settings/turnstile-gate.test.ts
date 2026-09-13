import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Turnstile is gated to production. A Cloudflare Turnstile site key is locked in
 * the Cloudflare dashboard to an explicit hostname allowlist, and a developer's
 * localhost is not usually on it — so anywhere but production the widget loops
 * the challenge forever and the server check fails closed, locking whoever is
 * working there out of their own login. Even with BOTH keys saved, `configured`
 * must be false unless NODE_ENV says production.
 *
 * The target used to be read from `VERCEL_ENV`, which left it ON in local and
 * test runs. NODE_ENV is the equivalent off that platform, and being off in
 * development is the safer half of the change.
 */

let settings: typeof import("@/lib/settings");
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const setEnv = (v: string | undefined) => {
  // NODE_ENV is readonly in the ambient types; write through a mutable view.
  const env = process.env as Record<string, string | undefined>;
  if (v === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = v;
};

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
  setEnv(ORIGINAL_NODE_ENV);
  await teardownTestDb();
});

test("both keys set + production → configured", async () => {
  setEnv("production");
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, true);
  assert.equal(cfg.siteKey, "0x_site_key");
});

test("both keys set + development → NOT configured (graceful-off)", async () => {
  setEnv("development");
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, false);
});

test("both keys set + test → NOT configured", async () => {
  setEnv("test");
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, false);
});

test("both keys set + no NODE_ENV at all → NOT configured (fails closed)", async () => {
  // An unset NODE_ENV is an unknown environment, and an unknown environment is
  // not production. Better a login without a bot check than a login nobody can
  // pass — the bot check is defence in depth, the password is the gate.
  setEnv(undefined);
  const cfg = await settings.getTurnstileConfig();
  assert.equal(cfg.configured, false);
});
