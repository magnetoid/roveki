import { test } from "node:test";
import assert from "node:assert/strict";

import { COMPANY_COLUMN_KEYS, CONTACT_COLUMN_KEYS } from "@/lib/crm/preferences-constants";
import { CONDITION_FIELDS as SEGMENT_FIELDS } from "@/lib/segments/types";
import { CONDITION_FIELDS as AUTOMATION_CONDITIONS, EVENT_OPTIONS } from "@/components/automation/defaults";
import { AUTOMATION_RECIPES } from "@/lib/automation/recipes";
import {
  NO_STORE_CONTACT_DEFAULT_KEYS,
  STORE_AUTOMATION_CONDITIONS,
  STORE_AUTOMATION_EVENTS,
  STORE_AUTOMATION_RECIPES,
  STORE_COMPANY_COLUMNS,
  STORE_CONTACT_COLUMNS,
  STORE_SEGMENT_FIELDS,
  effectiveContactSort,
  visibleContactColumns,
  withoutStore,
} from "./visibility";

function assertSubset(set: ReadonlySet<string>, canonical: readonly string[], what: string) {
  const known = new Set(canonical);
  for (const k of set) assert.ok(known.has(k), `${what}: "${k}" is not a real key`);
}

test("every store-only key names a real column, field, event, condition or recipe", () => {
  assertSubset(STORE_CONTACT_COLUMNS, CONTACT_COLUMN_KEYS, "contact columns");
  assertSubset(STORE_COMPANY_COLUMNS, COMPANY_COLUMN_KEYS, "company columns");
  assertSubset(STORE_SEGMENT_FIELDS, SEGMENT_FIELDS, "segment fields");
  assertSubset(STORE_AUTOMATION_EVENTS, EVENT_OPTIONS.map((e) => e.value), "automation events");
  assertSubset(STORE_AUTOMATION_CONDITIONS, AUTOMATION_CONDITIONS.map((c) => c.value), "automation conditions");
  assertSubset(STORE_AUTOMATION_RECIPES, AUTOMATION_RECIPES.map((r) => r.id), "automation recipes");
});

test("withoutStore drops only store keys, and only while the store is off", () => {
  const items = ["name", "spent", "pipeline", "orders"];
  const id = (s: string) => s;
  assert.deepEqual(withoutStore(items, id, STORE_CONTACT_COLUMNS, false), ["name", "pipeline"]);
  assert.deepEqual(withoutStore(items, id, STORE_CONTACT_COLUMNS, true), items);
});

test("a saved column choice is hidden, not rewritten, while the store is off", () => {
  const saved = ["name", "spent", "pipeline"];
  assert.deepEqual(visibleContactColumns(saved, false), ["name", "pipeline"]);
  assert.deepEqual(visibleContactColumns(saved, true), ["name", "spent", "pipeline"]);
  assert.deepEqual(saved, ["name", "spent", "pipeline"]);
});

test("with no saved choice, a store-less contacts list opens on the CRM columns", () => {
  assert.deepEqual(visibleContactColumns(undefined, false), [...NO_STORE_CONTACT_DEFAULT_KEYS]);
  for (const k of NO_STORE_CONTACT_DEFAULT_KEYS) assert.ok(!STORE_CONTACT_COLUMNS.has(k), `${k} is a store column`);
});

test("with the store off, the contacts sort defaults to last contact and an explicit store sort falls back to it", () => {
  assert.deepEqual(effectiveContactSort(undefined, undefined, true), { sort: "totalSpent", dir: "desc" });
  assert.deepEqual(effectiveContactSort("ordersCount", "asc", true), { sort: "ordersCount", dir: "asc" });
  assert.deepEqual(effectiveContactSort(undefined, undefined, false), { sort: "last_contacted", dir: "desc" });
  assert.deepEqual(effectiveContactSort("totalSpent", "asc", false), { sort: "last_contacted", dir: "desc" });
  assert.deepEqual(effectiveContactSort("last_contacted", "asc", false), { sort: "last_contacted", dir: "asc" });
});
