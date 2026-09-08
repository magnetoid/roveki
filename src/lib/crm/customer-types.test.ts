// → src/lib/crm/customer-types.test.ts (custom practitioner types, v0.5.129)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Custom practitioner/customer types ("Add another…"): registerCustomerType
 * persists team-added types on top of the built-in CUSTOMER_TYPES, idempotently,
 * so the type dropdown can offer them and the profile PATCH can accept them.
 */

let prefs: typeof import("@/lib/crm/project-preferences");

before(async () => {
  await installTestDb();
  prefs = await import("@/lib/crm/project-preferences");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a new custom type is stored and returned in canonical form", async () => {
  const saved = await prefs.registerCustomerType("  Pharmacy  ");
  assert.equal(saved, "Pharmacy");
  assert.deepEqual(await prefs.getCustomCustomerTypes(), ["Pharmacy"]);
});

test("registration is idempotent and case-insensitive (keeps first spelling, no dupes)", async () => {
  await prefs.registerCustomerType("Pharmacy");
  const again = await prefs.registerCustomerType("pharmacy");
  assert.equal(again, "Pharmacy", "returns the existing spelling");
  assert.deepEqual(await prefs.getCustomCustomerTypes(), ["Pharmacy"], "no duplicate stored");
});

test("a built-in type returns the built-in and is NOT added to the custom list", async () => {
  const saved = await prefs.registerCustomerType("clinic");
  assert.equal(saved, "clinic");
  assert.deepEqual(await prefs.getCustomCustomerTypes(), [], "built-ins never enter the custom list");
});

test("blank / whitespace-only input is rejected (null, nothing stored)", async () => {
  assert.equal(await prefs.registerCustomerType("   "), null);
  assert.equal(await prefs.registerCustomerType(""), null);
  assert.deepEqual(await prefs.getCustomCustomerTypes(), []);
});

test("multiple distinct types accumulate", async () => {
  await prefs.registerCustomerType("Pharmacy");
  await prefs.registerCustomerType("Medspa");
  assert.deepEqual(await prefs.getCustomCustomerTypes(), ["Pharmacy", "Medspa"]);
});
