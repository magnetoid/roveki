import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_FIELDS, mergeFieldsFor } from "./merge-fields";

test("with the store on, the designer offers every personalisation field", () => {
  assert.deepEqual(mergeFieldsFor(true).map((f) => f.token), MERGE_FIELDS.map((f) => f.token));
});

test("with the store off, the designer leaves out Days since last order and keeps the rest", () => {
  const tokens = mergeFieldsFor(false).map((f) => f.token);
  assert.ok(!tokens.includes("days_since_order"), "days since last order is a store figure");
  assert.deepEqual(tokens, MERGE_FIELDS.map((f) => f.token).filter((t) => t !== "days_since_order"));
});
