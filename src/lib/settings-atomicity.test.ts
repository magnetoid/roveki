import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * The settings blob holds every integration secret in ONE jsonb row, and readStored()
 * caches it PER INSTANCE for 60s. A setter that read that (possibly stale) cache and
 * wrote the WHOLE blob back would silently destroy any key another instance had
 * written inside the window — no concurrency required, just two serverless instances
 * and two admin actions a minute apart.
 *
 * These tests pin the invariant: a setter must only ever touch its OWN keys at the
 * database level. Every one of them fails against the pre-v0.5.49 read-modify-write
 * setters.
 *
 * Runs against the REAL migrated schema (shared fixture) — no hand-rolled DDL.
 */
let pg: PGlite;
let settings: typeof import("./settings");

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("./settings");
});

beforeEach(resetTestDb);

after(teardownTestDb);

const blob = async (): Promise<Record<string, unknown>> =>
  ((await pg.query<{ value: Record<string, unknown> }>(`SELECT value FROM settings WHERE key = 'credentials'`)).rows[0]
    ?.value ?? {});

/** Simulate ANOTHER instance writing a key straight to the DB, behind this
 * instance's back — exactly what a warm serverless peer does. */
const otherInstanceWrites = async (patch: Record<string, unknown>) => {
  await pg.query(
    `INSERT INTO settings (key, value) VALUES ('credentials', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = coalesce(settings.value,'{}'::jsonb) || $1::jsonb`,
    [JSON.stringify(patch)],
  );
};

test("a plugin toggle cannot destroy a secret another instance just saved", async () => {
  await settings.setPluginEnabled("stripe", true);
  // Warm THIS instance's cache so it predates the write below (the real trigger).
  await settings.getCredentials();
  await otherInstanceWrites({ stripeSecretKey: "sk_live_written_elsewhere" });

  await settings.setPluginEnabled("deals", true);

  const v = await blob();
  assert.equal(v.stripeSecretKey, "sk_live_written_elsewhere", "the peer's secret must survive a plugin toggle");
  const plugins = v.plugins as Record<string, boolean>;
  assert.equal(plugins.deals, true, "the new flag is written");
  assert.equal(plugins.stripe, true, "sibling plugin flags are not clobbered (jsonb || is shallow)");
});

test("branding save cannot destroy a secret another instance just saved", async () => {
  await settings.getCredentials();
  await otherInstanceWrites({ omnisendApiKey: "om_live_elsewhere" });

  await settings.setBranding({ brandName: "Acme", brandTagline: "We test things" });

  const v = await blob();
  assert.equal(v.omnisendApiKey, "om_live_elsewhere", "the peer's secret must survive a branding save");
  assert.equal(v.brandName, "Acme");
  assert.equal(v.brandTagline, "We test things");
});

test("brandLogoDark round-trips through set/getBranding and clears independently of brandLogo", async () => {
  const light = "data:image/png;base64,LIGHT";
  const dark = "data:image/png;base64,DARK";
  await settings.setBranding({ brandLogo: light, brandLogoDark: dark });

  let b = await settings.getBranding();
  assert.equal(b.brandLogo, light, "light logo stored");
  assert.equal(b.brandLogoDark, dark, "dark-mode logo stored + surfaced");

  // Clearing the dark variant leaves the light logo intact (the render falls back to it).
  await settings.setBranding({ brandLogoDark: "" });
  b = await settings.getBranding();
  assert.equal(b.brandLogoDark, null, "cleared dark logo reads back as null");
  assert.equal(b.brandLogo, light, "light logo untouched by clearing the dark one");
});

test("voice settings save only touches the keys it names", async () => {
  await settings.getCredentials();
  await otherInstanceWrites({ twilioAuthToken: "tw_secret_elsewhere" });

  await settings.saveVoiceSettings({ recording: false });

  const v = await blob();
  assert.equal(v.twilioAuthToken, "tw_secret_elsewhere", "the peer's secret must survive a voice save");
  assert.equal(v.voiceRecording, false);
});

test("clearing a field removes just that key, leaving peers' keys intact", async () => {
  await settings.setBranding({ brandName: "Acme" });
  await settings.getCredentials();
  await otherInstanceWrites({ anthropicApiKey: "sk-ant-elsewhere" });

  await settings.setBranding({ brandName: "" }); // "" clears

  const v = await blob();
  assert.ok(!("brandName" in v), "cleared key is removed, not left as empty/undefined");
  assert.equal(v.anthropicApiKey, "sk-ant-elsewhere", "the peer's secret must survive a clear");
});

test("the MFA policy switch cannot destroy a secret", async () => {
  await settings.getCredentials();
  await otherInstanceWrites({ wooConsumerSecret: "cs_elsewhere" });

  await settings.setMfaPolicy("required");

  const v = await blob();
  assert.equal(v.wooConsumerSecret, "cs_elsewhere");
  assert.equal(v.mfaPolicy, "required");
});

test("brandFileSlug: brand name slugged for backup filenames; 'roveki' when unset/absurd", async () => {
  // Unset → default.
  assert.equal(await settings.brandFileSlug(), "roveki");
  // A real brand name slugs to a filename-safe token (cache is cleared per write).
  await settings.setBranding({ brandName: "Skin & Glow Clinic" });
  assert.equal(await settings.brandFileSlug(), "skin-glow-clinic");
  // All-symbol names fall back rather than producing an empty prefix.
  await settings.setBranding({ brandName: "!!!" });
  assert.equal(await settings.brandFileSlug(), "roveki");
});
