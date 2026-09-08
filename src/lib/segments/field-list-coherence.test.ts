import { test } from "node:test";
import assert from "node:assert/strict";
import { CONDITION_FIELDS, SCALAR_FIELDS, PARAM_FIELDS, type Condition } from "./types";
import { criteriaSchema, SEGMENT_FIELDS } from "./schema";
import { buildWhere } from "./evaluate";
import { describeCriteria } from "./describe";

/**
 * A FIELD THE BUILDER OFFERS MUST BE A FIELD THE API WILL SAVE.
 *
 * The DSL's field list was written out by hand in six places — the type union,
 * an exported array, a zod enum, the SQL compiler's column map, the prose
 * labels, and the builder's control list. Only one of the six was checked
 * against the others, so they drifted, and the drift was invisible in exactly
 * the way that matters most:
 *
 *   `lastCallOutcome` reached the type, the compiler, the labels and the UI, but
 *   neither list in schema.ts. /api/segments/preview does no validation, so the
 *   builder showed a correct live count for a "Last call outcome" segment — and
 *   then POST /api/segments rejected it on save. Working preview, failed save,
 *   no clue why.
 *
 * The type is now derived from the arrays, which removes the type/array class of
 * drift outright. The rest cannot be enforced by the compiler because they are a
 * zod enum, a Record<string, …> and a React array, so they are enforced here —
 * by iterating the real list, never a copy of it.
 */

const only = (c: Condition) => ({ match: "all" as const, conditions: [c] });

/** A saveable condition per field: enough parameters that it isn't failed closed. */
const SAMPLE: Record<(typeof CONDITION_FIELDS)[number], Condition> = {
  ordersCount: { field: "ordersCount", op: "gte", value: 1 },
  paidOrdersCount: { field: "paidOrdersCount", op: "gte", value: 1 },
  totalSpent: { field: "totalSpent", op: "gte", value: 1 },
  aov: { field: "aov", op: "gte", value: 1 },
  recencyDays: { field: "recencyDays", op: "lte", value: 30 },
  frequency365: { field: "frequency365", op: "gte", value: 1 },
  tenureDays: { field: "tenureDays", op: "gte", value: 1 },
  avgInterpurchaseDays: { field: "avgInterpurchaseDays", op: "gte", value: 1 },
  daysUntilDue: { field: "daysUntilDue", op: "lte", value: 7 },
  reorderStatus: { field: "reorderStatus", op: "eq", value: "due" },
  rfmScore: { field: "rfmScore", op: "gte", value: 1 },
  rfmSegment: { field: "rfmSegment", op: "eq", value: "Champions" },
  rScore: { field: "rScore", op: "gte", value: 1 },
  fScore: { field: "fScore", op: "gte", value: 1 },
  mScore: { field: "mScore", op: "gte", value: 1 },
  lifecycleStage: { field: "lifecycleStage", op: "eq", value: "active" },
  frequencyBand: { field: "frequencyBand", op: "eq", value: "repeat" },
  clv: { field: "clv", op: "gte", value: 1 },
  cohortMonth: { field: "cohortMonth", op: "eq", value: "2026-01" },
  lastOrderAt: { field: "lastOrderAt", op: "not_null" },
  firstOrderAt: { field: "firstOrderAt", op: "not_null" },
  churnRisk: { field: "churnRisk", op: "gte", value: 70 },
  predictedClv: { field: "predictedClv", op: "gte", value: 500 },
  healthScore: { field: "healthScore", op: "lte", value: 40 },
  reorderConfidence: { field: "reorderConfidence", op: "eq", value: "high" },
  healthStatus: { field: "healthStatus", op: "eq", value: "At risk" },
  boughtProduct: { field: "boughtProduct", op: "eq", productId: 7 },
  notBoughtProduct: { field: "notBoughtProduct", op: "eq", productId: 7 },
  timesBoughtProduct: { field: "timesBoughtProduct", op: "gte", productId: 7, value: 2 },
  productDueStatus: { field: "productDueStatus", op: "eq", productId: 7, value: "due" },
  boughtCategory: { field: "boughtCategory", op: "eq", categoryId: 3 },
  notBoughtCategory: { field: "notBoughtCategory", op: "eq", categoryId: 3 },
  spentInLastDays: { field: "spentInLastDays", op: "gte", days: 90, value: 100 },
  hasTag: { field: "hasTag", op: "eq", tag: "vip" },
  notHasTag: { field: "notHasTag", op: "eq", tag: "vip" },
  lastCallOutcome: { field: "lastCallOutcome", op: "eq", value: "answered" },
};

test("every field the DSL defines survives the validator that saves a segment", () => {
  // THE regression. `criteriaSchema` is what POST /api/segments applies; a field
  // it rejects is a field nobody can save, however well it compiles.
  const rejected: string[] = [];
  for (const field of CONDITION_FIELDS) {
    const r = criteriaSchema.safeParse(only(SAMPLE[field]));
    if (!r.success) rejected.push(field);
  }
  assert.deepEqual(
    rejected,
    [],
    "these fields compile and are offered, but POST /api/segments refuses to save them:\n  " +
      rejected.join("\n  "),
  );
});

test("every field compiles to real SQL, not the fail-closed literal", () => {
  // Guards the opposite error: a field validated and labelled but never wired
  // into the compiler's column map would throw or silently match nobody.
  const broken: string[] = [];
  for (const field of CONDITION_FIELDS) {
    let where: string;
    try {
      where = buildWhere(only(SAMPLE[field])).where;
    } catch (e) {
      broken.push(`${field}: threw ${(e as Error).message}`);
      continue;
    }
    if (where === "false") broken.push(`${field}: compiled to "false" despite complete parameters`);
  }
  assert.deepEqual(broken, [], `fields the SQL compiler cannot handle:\n  ${broken.join("\n  ")}`);
});

test("every field has prose, so a saved segment can be read back", () => {
  const unlabelled: string[] = [];
  for (const field of CONDITION_FIELDS) {
    // describeCriteria falls back to the raw camelCase name, so the check is
    // that the description does NOT contain it verbatim.
    const prose = describeCriteria(only(SAMPLE[field]));
    if (prose.includes(field)) unlabelled.push(field);
  }
  assert.deepEqual(
    unlabelled,
    [],
    "these render as raw field names on the segment page — add them to FIELD_LABELS in describe.ts:\n  " +
      unlabelled.join("\n  "),
  );
});

test("the exported list and the type are the same list", () => {
  // SEGMENT_FIELDS is what the fail-closed test iterates. If it were ever
  // reverted to a hand-copy, that test would silently stop covering the
  // difference — which is precisely how lastCallOutcome went unguarded.
  assert.deepEqual([...SEGMENT_FIELDS], [...CONDITION_FIELDS]);
  assert.deepEqual([...CONDITION_FIELDS], [...SCALAR_FIELDS, ...PARAM_FIELDS]);
  assert.equal(new Set(CONDITION_FIELDS).size, CONDITION_FIELDS.length, "duplicate field name");
  assert.ok(CONDITION_FIELDS.length >= 35, `expected the full DSL, saw ${CONDITION_FIELDS.length}`);
});

test("the nightly model is actually reachable now", () => {
  // The point of the change: churn and value modelling runs every night and had
  // no door into a segment, a campaign audience or an automation trigger.
  for (const field of ["churnRisk", "predictedClv", "healthScore", "healthStatus"] as const) {
    assert.ok(CONDITION_FIELDS.includes(field), `${field} is not in the DSL`);
    assert.ok(criteriaSchema.safeParse(only(SAMPLE[field])).success, `${field} cannot be saved`);
    const { where, params } = buildWhere(only(SAMPLE[field]));
    assert.notEqual(where, "false", `${field} fails closed with a complete condition`);
    assert.equal(params.length, 1, `${field} should parameterise its value, not inline it`);
  }

  // And the combination the whole exercise is for: valuable AND at risk.
  const both = buildWhere({
    match: "all",
    conditions: [SAMPLE.predictedClv, SAMPLE.churnRisk],
  });
  assert.match(both.where, /predicted_clv/);
  assert.match(both.where, /churn_risk/);
  assert.deepEqual(both.params, [500, 70]);
});
