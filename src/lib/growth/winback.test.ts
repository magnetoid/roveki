import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { reactivationScore } from "./winback";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

test("a customer just past their usual cadence scores high", () => {
  const s = reactivationScore({ recencyDays: 35, medianIntervalDays: 30, paidOrdersCount: 6, lifecycleStage: "At-Risk" });
  assert.ok(s >= 80, `expected high score, got ${s}`);
});

test("a customer far past their cadence scores low", () => {
  const s = reactivationScore({ recencyDays: 365, medianIntervalDays: 30, paidOrdersCount: 2, lifecycleStage: "Churned" });
  assert.ok(s <= 20, `expected low score, got ${s}`);
});

test("loyalty (more past orders) raises the score", () => {
  const base = { recencyDays: 90, medianIntervalDays: 45, lifecycleStage: "Churned" as const };
  const loyal = reactivationScore({ ...base, paidOrdersCount: 10 });
  const oneOff = reactivationScore({ ...base, paidOrdersCount: 1 });
  assert.ok(loyal > oneOff, `loyal ${loyal} should beat one-off ${oneOff}`);
});

test("At-Risk is more recoverable than Churned, all else equal", () => {
  const base = { recencyDays: 90, medianIntervalDays: 45, paidOrdersCount: 4 };
  const atRisk = reactivationScore({ ...base, lifecycleStage: "At-Risk" });
  const churned = reactivationScore({ ...base, lifecycleStage: "Churned" });
  assert.ok(atRisk > churned, `at-risk ${atRisk} should beat churned ${churned}`);
});

test("score is always clamped to 0–100", () => {
  for (const c of [
    { recencyDays: 0, medianIntervalDays: 30, paidOrdersCount: 50, lifecycleStage: "At-Risk" },
    { recencyDays: 9999, medianIntervalDays: 10, paidOrdersCount: 0, lifecycleStage: "Churned" },
    { recencyDays: null, medianIntervalDays: null, paidOrdersCount: null, lifecycleStage: null },
  ]) {
    const s = reactivationScore(c);
    assert.ok(s >= 0 && s <= 100, `out of range: ${s}`);
  }
});

/**
 * REGRESSION (audit A9): listLapsed had no deterministic final tiebreak — the SQL
 * pool ordered only by recency_days (integer, heavy ties) with a LIMIT, and the JS
 * re-sort's chain (score → totalSpent) also ended without a unique key. Rows tied
 * on all of those came out arbitrarily, so the pool cut and top-N display flickered
 * between identical requests. The fix adds customer_key as the final tiebreak in
 * BOTH orderings.
 */
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let winback: typeof import("@/lib/growth/winback");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  winback = await import("@/lib/growth/winback");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("tied lapsed customers come back in deterministic customer_key order", async () => {
  // Every row is IDENTICAL on every ranking input → same score, same spend → only
  // the customer_key tiebreak can order them. Inserted in DESCENDING key order so
  // the pre-fix heap/insertion order is the reverse of correct.
  for (const k of ["e@x.com", "d@x.com", "c@x.com", "b@x.com", "a@x.com"]) {
    await db.insert(schema.customerMetrics).values({
      customerKey: k, email: k, source: "woo", lifecycleStage: "Churned",
      totalSpent: "100", recencyDays: 200, paidOrdersCount: 3, medianInterpurchaseDays: "30",
    });
  }
  const first = (await winback.listLapsed(60)).rows.map((r) => r.customerKey);
  assert.deepEqual(first, ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"], "ascending customer_key");
  const second = (await winback.listLapsed(60)).rows.map((r) => r.customerKey);
  assert.deepEqual(second, first, "stable across identical calls");
});

test("the top-N cut is stable when the boundary falls on tied rows", async () => {
  const keys = Array.from({ length: 10 }, (_, i) => `c${String(9 - i).padStart(2, "0")}@x.com`);
  for (const k of keys) {
    await db.insert(schema.customerMetrics).values({
      customerKey: k, email: k, source: "woo", lifecycleStage: "At-Risk",
      totalSpent: "50", recencyDays: 100, paidOrdersCount: 1,
    });
  }
  const top3 = (await winback.listLapsed(3)).rows.map((r) => r.customerKey);
  assert.deepEqual(top3, ["c00@x.com", "c01@x.com", "c02@x.com"], "lowest three keys, deterministically");
});
