import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { SEGMENT_FIELDS } from "./schema";
import { PARAM_FIELDS, type Condition, type SegmentCriteria } from "./types";

/**
 * THE invariant: an INCOMPLETE segment condition must match NO ONE — never
 * everyone. A segment drives `scheduleCampaign` (mass send) and `pushSegment`
 * (mass Omnisend tag), so a condition that silently selects the whole customer
 * base is the most expensive bug this DSL can have.
 *
 * The schema makes productId / categoryId / days / tag all optional and never
 * ties them to a field, so an unfinished condition DOES reach the SQL builder.
 * In the negated forms that inverts: `NOT EXISTS (... = NULL)` is TRUE for every
 * row.
 *
 * This test iterates SEGMENT_FIELDS — the real exported list — and executes the
 * generated SQL against a real Postgres, so it covers fields nobody thought to
 * write a case for. That matters: the first version of the guard fixed only
 * productId/categoryId, and a hand-enumerated test "passed" while `notHasTag` and
 * `spentInLastDays` still selected the entire base.
 *
 * Runs against the SHARED real-migration fixture (src/lib/test/db) so the tables
 * queried here are exactly the production schema, not hand-written DDL.
 */
let pg: PGlite;
let evaluate: typeof import("./evaluate");

const KEYS = ["a@x.com", "b@x.com", "c@x.com"];

/** Three fully-populated customers, so a match-everyone bug returns all 3. */
async function seed(): Promise<void> {
  for (const k of KEYS) {
    await pg.query(
      `INSERT INTO customer_metrics (customer_key, email, orders_count, paid_orders_count, total_spent, aov,
        recency_days, frequency365, tenure_days, avg_interpurchase_days, days_until_due, reorder_status,
        rfm_score, rfm_segment, r_score, f_score, m_score, lifecycle_stage, frequency_band, clv, cohort_month,
        last_order_at, first_order_at)
       VALUES ($1,$1,3,3,300,100,10,2,400,45,5,'due_soon','555','Champions',5,5,5,'Active','repeat',900,'2026-01',
        now() - interval '10 days', now() - interval '400 days')`,
      [k],
    );
    await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ($1, 'VIP')`, [k]);
    // Named columns — the real table leads with org_id/project_id, so positional
    // VALUES would misalign (the hand-DDL used the old positional order).
    await pg.query(
      `INSERT INTO customer_product_stats (customer_key, product_id, times_purchased, due_status)
       VALUES ($1, 42, 3, 'due_soon')`,
      [k],
    );
  }
  await pg.query(`INSERT INTO woo_product_categories (product_id, category_id) VALUES (42, 7)`);
}

before(async () => {
  ({ pg } = await installTestDb());
  evaluate = await import("./evaluate");
});

beforeEach(async () => {
  await resetTestDb();
  await seed();
});

after(teardownTestDb);

const only = (c: Condition): SegmentCriteria => ({ match: "all", conditions: [c] });

test("NO field can select the whole customer base when its parameter is missing", async () => {
  const offenders: string[] = [];
  for (const field of SEGMENT_FIELDS) {
    // A bare condition: field + op, no productId/categoryId/days/tag/value. This is
    // what a half-built segment (or a crafted API body) actually looks like.
    for (const op of ["eq", "ne", "lt", "lte"] as const) {
      const keys = await evaluate.matchingKeys(only({ field, op } as Condition));
      if (keys.length === KEYS.length) offenders.push(`${field} (op:${op}) → matched ALL ${keys.length}`);
    }
  }
  assert.deepEqual(offenders, [], `these incomplete conditions select the ENTIRE base:\n  ${offenders.join("\n  ")}`);
});

test("an empty-string tag is treated as missing, not as a real tag", async () => {
  // "" is not nullish, so `c.tag ?? c.value` yields it happily.
  for (const field of ["hasTag", "notHasTag"] as const) {
    for (const tag of ["", "   "]) {
      const keys = await evaluate.matchingKeys(only({ field, op: "eq", tag }));
      assert.equal(keys.length, 0, `${field} with tag ${JSON.stringify(tag)} must match nobody, matched ${keys.length}`);
    }
  }
});

test("spentInLastDays without a window matches nobody (not everybody)", async () => {
  // days omitted → interval '0 days' → sum 0 → `lt 100` would match everyone.
  const keys = await evaluate.matchingKeys(only({ field: "spentInLastDays", op: "lt", value: 100 }));
  assert.equal(keys.length, 0, `matched ${keys.length}`);
  assert.equal((await evaluate.matchingKeys(only({ field: "spentInLastDays", op: "lte", value: 0 }))).length, 0);
  assert.equal((await evaluate.matchingKeys(only({ field: "spentInLastDays", op: "eq", value: 0 }))).length, 0);
});

test("every parameterised field still WORKS when its parameter is supplied", async () => {
  // The guard must fail closed on incomplete input without breaking real segments.
  const complete: Condition[] = [
    { field: "hasTag", op: "eq", tag: "VIP" },
    { field: "boughtProduct", op: "eq", productId: 42 },
    { field: "timesBoughtProduct", op: "gte", productId: 42, value: 1 },
    { field: "productDueStatus", op: "eq", productId: 42, value: "due_soon" },
    { field: "boughtCategory", op: "eq", categoryId: 7 },
  ];
  for (const c of complete) {
    const keys = await evaluate.matchingKeys(only(c));
    assert.equal(keys.length, KEYS.length, `${c.field} with its parameter should match all 3, matched ${keys.length}`);
  }
  // …and the negated forms still exclude correctly.
  assert.equal((await evaluate.matchingKeys(only({ field: "notHasTag", op: "eq", tag: "VIP" }))).length, 0);
  assert.equal((await evaluate.matchingKeys(only({ field: "notBoughtProduct", op: "eq", productId: 42 }))).length, 0);
  assert.equal((await evaluate.matchingKeys(only({ field: "notHasTag", op: "eq", tag: "NOT-A-TAG" }))).length, KEYS.length);
});

test("every parameterised field declares a completeness rule", async () => {
  // A new parameterised field added without a COMPLETE entry would silently rely
  // on NULL-binding behaviour. Prove the guard actually fires for each of them.
  //
  // This used to hand-copy the list and then assert `SEGMENT_FIELDS.length ===
  // 21 + PARAMETERISED.length` to catch drift — but a hand-copied list plus a
  // magic number is the drift, only noisier: the count had to be edited by hand
  // too, and a field could be added to both places while being wrong in neither.
  // PARAM_FIELDS is now the same array the DSL and the validator are built from.
  for (const field of PARAM_FIELDS) {
    const { where } = evaluate.buildWhere(only({ field, op: "eq" } as Condition));
    assert.equal(where, "false", `${field} with no parameter must compile to "false", got: ${where}`);
  }
  assert.ok(PARAM_FIELDS.length >= 9, `expected the real parameterised list, saw ${PARAM_FIELDS.length}`);
});

test("not_in with an empty list fails closed (matches nobody)", async () => {
  // "Not in []" is vacuously true, but the only way it occurs is a half-built
  // condition — vacuous truth here means selecting the ENTIRE base.
  for (const value of [[], undefined] as const) {
    const keys = await evaluate.matchingKeys(
      only({ field: "lifecycleStage", op: "not_in", value } as unknown as Condition),
    );
    assert.equal(keys.length, 0, `not_in ${JSON.stringify(value)} matched ${keys.length}`);
  }
  // …while a populated not_in still works (and keeps NULL rows by design).
  const keys = await evaluate.matchingKeys(only({ field: "lifecycleStage", op: "not_in", value: ["Active"] }));
  assert.equal(keys.length, 0, "all three test customers are Active");
  const others = await evaluate.matchingKeys(only({ field: "lifecycleStage", op: "not_in", value: ["Lapsed"] }));
  assert.equal(others.length, KEYS.length, "nobody is Lapsed, so everyone qualifies");
});
