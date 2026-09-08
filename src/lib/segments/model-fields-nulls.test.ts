import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { Condition, SegmentCriteria } from "./types";

/**
 * THE MODEL FIELDS ARE NULL FOR ANYONE THE MODEL HAS NEVER SCORED.
 *
 * `labelPass()` writes churn_risk / predicted_clv / health_score / health_status
 * only `WHERE source = 'woo'` (analytics/recompute.ts), and churn_risk is null
 * even for a woo customer who has never ordered. Manually-added contacts —
 * imported leads, people typed in by hand — therefore hold NULL forever.
 *
 * That interacts with two deliberate choices in the compiler: `ne` renders as
 * IS DISTINCT FROM, and `not_in` explicitly re-includes NULLs, both so a "not X"
 * segment doesn't silently drop unknowns. Correct in general — but it means a
 * negative condition on a model field pulls in the entire unscored book, and a
 * segment is what freezes a campaign audience.
 *
 * These tests pin BOTH directions so the behaviour is a decision on record
 * rather than a surprise found in a send report.
 */

let pg: PGlite;
let evaluate: typeof import("./evaluate");

const only = (c: Condition): SegmentCriteria => ({ match: "all", conditions: [c] });

before(async () => {
  ({ pg } = await installTestDb());
  evaluate = await import("./evaluate");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  // A scored buyer: high risk, high predicted value, unhealthy.
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, source, orders_count, churn_risk, predicted_clv, health_score, health_status)
     VALUES ('scored@x.com','scored@x.com','woo',4,82,1500,30,'At risk')`,
  );
  // A scored buyer at the healthy end.
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, source, orders_count, churn_risk, predicted_clv, health_score, health_status)
     VALUES ('healthy@x.com','healthy@x.com','woo',9,12,4000,88,'VIP')`,
  );
  // A manual contact the nightly model never touches — every model column NULL.
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, source, orders_count)
     VALUES ('manual@x.com','manual@x.com','manual',0)`,
  );
});

test("a positive threshold selects only scored customers", async () => {
  const keys = await evaluate.matchingKeys(only({ field: "churnRisk", op: "gte", value: 70 }));
  assert.deepEqual(keys, ["scored@x.com"], "a NULL churn_risk must not satisfy >= 70");
});

test("the combination this was built for: valuable AND at risk", async () => {
  const keys = await evaluate.matchingKeys({
    match: "all",
    conditions: [
      { field: "predictedClv", op: "gte", value: 1000 },
      { field: "churnRisk", op: "gte", value: 70 },
    ],
  });
  assert.deepEqual(keys, ["scored@x.com"], "high-value + high-risk should be exactly the one customer");
});

test("health status segments on the band, not the raw score", async () => {
  assert.deepEqual(await evaluate.matchingKeys(only({ field: "healthStatus", op: "eq", value: "At risk" })), [
    "scored@x.com",
  ]);
  assert.deepEqual(await evaluate.matchingKeys(only({ field: "healthScore", op: "lte", value: 40 })), [
    "scored@x.com",
  ]);
});

test("a NEGATIVE condition on a model field also matches everyone unscored", async () => {
  // Documented, not accidental: `ne` is IS DISTINCT FROM so unknowns survive a
  // "not X" filter. The consequence for a campaign audience is that "health is
  // not VIP" includes every contact that has never been scored — which is why
  // the builder offers these as thresholds and the AI prompt steers to positive
  // comparisons. If this ever needs to change, change it deliberately here.
  const keys = await evaluate.matchingKeys(only({ field: "healthStatus", op: "ne", value: "VIP" }));
  assert.deepEqual(
    keys.sort(),
    ["manual@x.com", "scored@x.com"],
    "expected the unscored contact to be included by a negative condition",
  );
});

test("the model columns are parameterised, never inlined", async () => {
  const { where, params } = evaluate.buildWhere(only({ field: "predictedClv", op: "gte", value: 500 }));
  assert.match(where, /m\.predicted_clv/);
  assert.doesNotMatch(where, /500/, "the value must be bound, not interpolated");
  assert.deepEqual(params, [500]);
});
