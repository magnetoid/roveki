import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * CONVERTING A SHIPPED FEATURE TO A PLUGIN MUST NOT SWITCH IT OFF.
 *
 * Win-back, the Notes board, Companies, Deduplication and AI Insights were
 * ordinary always-on pages before they became plugins. The settings blob only
 * ever holds the choices an admin has actually made, so on every existing
 * workspace these five ids are simply absent from the `plugins` map. Absent has
 * to mean ON — a deploy that silently removed five features from the sidebar
 * would be the registry's own stated rule ("already shipped → default ON")
 * broken in the one place it matters.
 *
 * The second half is the switch itself: once an admin turns one off, the page
 * helper says off and the route guard refuses.
 */

const CONVERTED = ["winback", "notes", "companies", "dedup", "ai-insights"] as const;

let plugins: typeof import("./plugins");
let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  plugins = await import("./plugins");
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // The settings read is cached in-process; an empty merge clears it.
  await settings.mergeCredentials({});
});

test("the five converted features are registered, default on, and need no configuration", async () => {
  for (const id of CONVERTED) {
    const meta = plugins.getPlugin(id);
    assert.ok(meta, `"${id}" is not in the registry`);
    assert.equal(meta.defaultEnabled, true, `"${id}" must default to on — it was already shipped`);
  }
  const views = await plugins.listPluginViews();
  for (const id of CONVERTED) {
    const view = views.find((v) => v.id === id);
    assert.equal(view?.configured, true, `"${id}" has nothing to configure and must not badge "not configured"`);
  }
});

test("new plugins default to on with an empty settings row", async () => {
  const enabled = await plugins.enabledPluginIds();
  for (const id of CONVERTED) {
    assert.ok(enabled.includes(id), `"${id}" disappeared on a workspace that never chose`);
    assert.equal(await plugins.guardPlugin(id), null, `"${id}" route guard refused while on`);
  }
});

test("a new plugin switched off is reported off, and its guard answers 403", async () => {
  for (const id of CONVERTED) {
    await settings.setPluginEnabled(id, false);
    assert.equal(await plugins.isPluginEnabled(id), false, `"${id}" still reports on after being switched off`);
    const refused = await plugins.guardPlugin(id);
    assert.equal(refused?.status, 403, `"${id}" guard let a request through while off`);
    const body = (await refused?.json()) as { error?: string } | undefined;
    assert.match(body?.error ?? "", /plugin is turned off/);
  }
  // Switching one off must leave its neighbours alone (the merge is per-key).
  await resetTestDb();
  await settings.mergeCredentials({});
  await settings.setPluginEnabled("winback", false);
  const enabled = await plugins.enabledPluginIds();
  assert.equal(enabled.includes("winback"), false);
  for (const id of CONVERTED.filter((x) => x !== "winback")) {
    assert.ok(enabled.includes(id), `switching Win-back off also switched "${id}" off`);
  }
});

test("switching a plugin back on restores it", async () => {
  await settings.setPluginEnabled("companies", false);
  await settings.setPluginEnabled("companies", true);
  assert.equal(await plugins.isPluginEnabled("companies"), true);
  assert.equal(await plugins.guardPlugin("companies"), null);
});
