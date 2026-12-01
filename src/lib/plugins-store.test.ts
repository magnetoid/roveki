import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * "Online store" is a plugin other plugins depend on: a business with no
 * online store switches it off and every store-shaped plugin goes with it,
 * without losing the admin's own on/off choice for each one.
 */

const DEPENDENTS = ["commerce", "winback", "dynamic-newsletters", "ai-insights"] as const;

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

test("Online store is registered, on by default, and needs a store connection to count as configured", async () => {
  assert.equal(plugins.getPlugin("store")?.defaultEnabled, true);
  const view = (await plugins.listPluginViews()).find((v) => v.id === "store");
  assert.equal(view?.configured, false);
});

test("with the store off, every plugin that needs it is off and refuses", async () => {
  await settings.setPluginEnabled("store", false);
  assert.equal(await plugins.isStoreOn(), false);
  const ids = await plugins.enabledPluginIds();
  for (const id of DEPENDENTS) {
    assert.equal(await plugins.isPluginEnabled(id), false, `${id} must be off`);
    assert.equal((await plugins.guardPlugin(id))?.status, 403, `${id} must refuse`);
    assert.ok(!ids.includes(id), `${id} must not be listed as enabled`);
  }
});

test("switching the store back on restores each dependent plugin's own state", async () => {
  await settings.setPluginEnabled("winback", false);
  await settings.setPluginEnabled("store", false);
  await settings.setPluginEnabled("store", true);
  assert.equal(await plugins.isPluginEnabled("winback"), false);
  assert.equal(await plugins.isPluginEnabled("commerce"), true);
});

test("a blocked plugin says what it needs", async () => {
  await settings.setPluginEnabled("store", false);
  const views = await plugins.listPluginViews();
  for (const id of DEPENDENTS) {
    assert.equal(views.find((v) => v.id === id)?.blockedBy, "Online store", id);
  }
  assert.equal(views.find((v) => v.id === "store")?.blockedBy, null);
  assert.equal(views.find((v) => v.id === "notes")?.blockedBy, null);
});

test("Irving Books: commerce once switched off does not turn the store off", async () => {
  await settings.setPluginEnabled("commerce", false);
  assert.equal(await plugins.isStoreOn(), true);
  assert.equal(await plugins.isPluginEnabled("commerce"), false);
});

test("pluginBlockedBy names the required plugin that is off", () => {
  assert.equal(plugins.pluginBlockedBy("commerce", { store: false }), "Online store");
  assert.equal(plugins.pluginBlockedBy("commerce", {}), null);
  assert.equal(plugins.pluginBlockedBy("notes", { store: false }), null);
});
