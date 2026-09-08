import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { buildWhere, criteriaBaseTables } from "./evaluate";
import { CONDITION_FIELDS, type Condition, type ConditionField, type SegmentCriteria } from "./types";

/**
 * Deep sweep 2026-08-01: `materializeAll` guarded against materializing off a
 * half-rebuilt base by counting `customer_metrics` ONCE before its loop. Both
 * halves were wrong.
 *
 *   1. WRONG TABLE. runRecompute TRUNCATEs customer_product_stats, then refills
 *      customer_metrics, and only then refills customer_product_stats. Between
 *      those two the sentinel reads populated and the table the product segments
 *      actually read is empty — so the guard passes exactly when it must not.
 *   2. WRONG TIME. One sample before a CONCURRENCY-4 loop over ~60 segments says
 *      nothing about a recompute that starts while the loop is running, which is
 *      the documented race the guard was written for.
 *
 * The result was a silent, durable wipe: zero keys hit the unconditional
 * "delete every member" branch, memberCount was written 0, and if an Omnisend
 * push followed it classified the whole audience as leavers and untagged them.
 *
 * These tests pin BOTH directions of the failure and, most importantly, pin the
 * CLASS: the product-aware field list is derived by compiling every field, not
 * hand-written here, so a seventh product field cannot be added without either
 * being covered or turning this red.
 */

let pg: PGlite;
let service: typeof import("./service");

const one = (c: Condition): SegmentCriteria => ({ match: "all", conditions: [c] });

/** A complete, non-degenerate condition for every field, so buildWhere emits real SQL. */
const SAMPLE: Record<ConditionField, Condition> = {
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
  rfmSegment: { field: "rfmSegment", op: "eq", value: "champions" },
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

test("criteriaBaseTables agrees with the SQL each field actually compiles to (whole field list)", () => {
  const fields = Object.keys(SAMPLE) as ConditionField[];
  const wrong: string[] = [];
  for (const f of fields) {
    const criteria = one(SAMPLE[f]);
    const { where } = buildWhere(criteria);
    assert.notEqual(where, "false", `SAMPLE[${f}] is incomplete — buildWhere failed it closed, so this proves nothing`);
    const readsStats = where.includes("customer_product_stats");
    const guarded = criteriaBaseTables(criteria).includes("customer_product_stats");
    if (readsStats !== guarded) wrong.push(`${f}: SQL reads stats=${readsStats} but guard says ${guarded}`);
  }
  assert.deepEqual(wrong, [], `the base-table guard disagrees with the compiled SQL:\n  ${wrong.join("\n  ")}`);
  // Sanity: the derivation must actually be finding product fields, or the loop
  // above would pass vacuously if buildWhere stopped emitting the subquery.
  assert.ok(
    fields.some((f) => criteriaBaseTables(one(SAMPLE[f])).includes("customer_product_stats")),
    "no field mapped to customer_product_stats — the derivation is broken, not the fields",
  );
});

test("SAMPLE covers every field the DSL defines", () => {
  // ConditionField is a type, so the compiler enforces this on the Record above:
  // a new field makes SAMPLE a type error. This asserts the runtime half — that
  // nobody satisfied the compiler with a placeholder the builder fails closed on.
  // Compared against the real list rather than a magic number, so it cannot drift.
  assert.deepEqual(
    Object.keys(SAMPLE).sort(),
    [...CONDITION_FIELDS].sort(),
    "SAMPLE and the DSL's field list disagree",
  );
});

before(async () => {
  ({ pg } = await installTestDb());
  service = await import("./service");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, total_spent) VALUES ('a@x.com', 900), ('b@x.com', 800)`,
  );
  await pg.query(`INSERT INTO customer_product_stats (customer_key, product_id, times_purchased, due_status)
    VALUES ('a@x.com', 7, 3, 'due'), ('b@x.com', 7, 1, 'ok')`);
  // 1 = product segment, 2 = scalar segment, 3 = negated product segment.
  await pg.query(`INSERT INTO segments (slug, name, criteria) VALUES
    ('bought-7', 'Bought 7', '{"match":"all","conditions":[{"field":"boughtProduct","op":"eq","productId":7}]}'::jsonb),
    ('spenders', 'Spenders', '{"match":"all","conditions":[{"field":"totalSpent","op":"gte","value":500}]}'::jsonb),
    ('never-7', 'Never 7', '{"match":"all","conditions":[{"field":"notBoughtProduct","op":"eq","productId":7}]}'::jsonb)`);
});

const memberCount = async (id: number) => {
  const { rows } = await pg.query<{ n: number }>(
    `SELECT count(*)::int n FROM segment_members WHERE segment_id = $1`,
    [id],
  );
  return rows[0]!.n;
};

const segRow = async (id: number) => {
  const { rows } = await pg.query<{ member_count: number; last_evaluated_at: string | null }>(
    `SELECT member_count, last_evaluated_at::text FROM segments WHERE id = $1`,
    [id],
  );
  return rows[0]!;
};

test("a product segment is NOT wiped when customer_product_stats is mid-rebuild", async () => {
  assert.equal(await service.materializeSegment(1), 2, "populates normally first");
  const before = await segRow(1);

  // Exactly the state recompute leaves between TRUNCATE and the refill:
  // customer_metrics full, customer_product_stats empty.
  await pg.query(`TRUNCATE customer_product_stats`);

  const n = await service.materializeSegment(1);
  assert.equal(n, 2, "returns the membership it left alone, not 0");
  assert.equal(await memberCount(1), 2, "the audience must survive — this wipe was durable in production");

  const after = await segRow(1);
  assert.equal(after.member_count, 2, "memberCount must not be stamped 0 — the Omnisend push reads it");
  assert.equal(
    after.last_evaluated_at,
    before.last_evaluated_at,
    "nothing was evaluated, so the skipped pass must not move lastEvaluatedAt — that timestamp is how staleness is judged",
  );
});

test("a NEGATED product segment does not swallow the whole customer base", async () => {
  // The opposite failure, and the more dangerous one: NOT EXISTS against an
  // empty table is TRUE for everyone, so this segment would match the entire
  // base and a push would tag all of them.
  assert.equal(await service.materializeSegment(3), 0, "nobody qualifies while stats are populated");
  await pg.query(`TRUNCATE customer_product_stats`);
  assert.equal(await service.materializeSegment(3), 0);
  assert.equal(await memberCount(3), 0, "an empty base must never mass-ADD");
});

test("a scalar segment still materializes while the product table is empty", async () => {
  // The guard is per-segment and per-table: it must not stall segments whose SQL
  // never touches customer_product_stats, or a product rebuild would freeze
  // every other audience in the app.
  await pg.query(`TRUNCATE customer_product_stats`);
  assert.equal(await service.materializeSegment(2), 2);
  assert.equal(await memberCount(2), 2);
});

test("an empty customer_metrics stops even a scalar segment being wiped", async () => {
  assert.equal(await service.materializeSegment(2), 2);
  await pg.query(`TRUNCATE customer_metrics`);
  assert.equal(await service.materializeSegment(2), 2);
  assert.equal(await memberCount(2), 2);
});

test("a criteria edit mid-recompute leaves membership alone, even with tables non-empty", async () => {
  // The other direction of the same bug. "Non-empty" cannot distinguish a
  // finished rebuild from one three statements in: recompute DELETEs and
  // re-INSERTs customer_metrics without a transaction, so a segment saved
  // halfway through matches a FRACTION of the audience and stores that as the
  // truth — no table is ever empty, so an emptiness check sails straight past it.
  // Callers that aren't materializeAll therefore refuse outright while a
  // recompute is in flight.
  const { tryAcquireLock, releaseLock } = await import("@/lib/db-lock");
  const { RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S } = await import("@/lib/analytics/recompute");

  await service.materializeSegment(2);
  assert.equal(await memberCount(2), 2);

  const token = await tryAcquireLock(RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S);
  assert.ok(token);
  try {
    // A partially rebuilt base: one of the two customers is back, the other not.
    await pg.query(`DELETE FROM customer_metrics WHERE customer_key = 'b@x.com'`);
    assert.equal(await service.materializeSegment(2), 2, "returns what it left alone");
    assert.equal(await memberCount(2), 2, "must not drop b@x.com on a half-built base");
  } finally {
    await releaseLock(RECOMPUTE_LOCK, token!);
  }
});

test("materializeAll refuses to run while a recompute holds the lock", async () => {
  const { tryAcquireLock, releaseLock } = await import("@/lib/db-lock");
  const { RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S } = await import("@/lib/analytics/recompute");

  await service.materializeSegment(1);
  const token = await tryAcquireLock(RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S);
  assert.ok(token, "test setup: the lock should be free");
  try {
    // Recompute has just truncated; a materializeAll that ran anyway would wipe
    // segment 1. Holding the same lock recompute holds is what prevents it.
    await pg.query(`TRUNCATE customer_product_stats`);
    const out = await service.materializeAll();
    assert.deepEqual(out, { segments: 0, members: 0 }, "skipped, not run");
  } finally {
    await releaseLock(RECOMPUTE_LOCK, token!);
  }
  assert.equal(await memberCount(1), 2, "membership untouched by the skipped pass");

  // And it runs normally once the lock is free.
  const out = await service.materializeAll();
  assert.equal(out.segments, 3);
});
