import { test } from "node:test";
import assert from "node:assert/strict";
import { pluginOn } from "@/components/plugins-provider";

test("with no provider the store reads on, so a missed wrapper shows store UI instead of hiding it", () => {
  assert.equal(pluginOn(null, "store"), true);
});

test("with no provider every other plugin reads off", () => {
  assert.equal(pluginOn(null, "stripe"), false);
});

test("inside a provider the set decides, store included", () => {
  assert.equal(pluginOn(new Set(["stripe"]), "store"), false);
  assert.equal(pluginOn(new Set(["store"]), "store"), true);
  assert.equal(pluginOn(new Set(), "stripe"), false);
});
