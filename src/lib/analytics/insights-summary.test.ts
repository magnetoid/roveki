import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let mod: typeof import("./insights-summary");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  mod = await import("./insights-summary");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("getInsightsSummary rolls up customer counts + predictive totals", async () => {
  await db.insert(schema.customerMetrics).values([
    { customerKey: "a@x.com", source: "woo", totalSpent: "300", predictedClv: "120", churnRisk: 10, frequencyBand: "frequent_vip", lifecycleStage: "Active", reorderStatus: "overdue" },
    { customerKey: "b@x.com", source: "woo", totalSpent: "100", predictedClv: "40", churnRisk: 50, frequencyBand: "regular", lifecycleStage: "At-Risk", reorderStatus: "due_soon" },
    { customerKey: "c@x.com", source: "woo", totalSpent: "0", predictedClv: "0", churnRisk: 90, frequencyBand: "one_time", lifecycleStage: "Lapsed", reorderStatus: "not_yet" },
  ]);

  const s = await mod.getInsightsSummary();
  assert.equal(s.customers, 3);
  assert.equal(s.vip, 1, "one frequent_vip");
  assert.equal(s.active, 1);
  assert.equal(s.atRisk, 1);
  assert.equal(s.lapsed, 1);
  assert.equal(s.reorderOverdue, 1);
  assert.equal(s.reorderDueSoon, 1);
  assert.equal(s.avgChurnRisk, 50, "mean of 10/50/90");
  assert.equal(s.totalPredictedClv, 160, "120 + 40");
  assert.equal(s.totalSpend, 400, "300 + 100");
});

test("getInsightsSummary is empty-safe (no rows)", async () => {
  const s = await mod.getInsightsSummary();
  assert.equal(s.customers, 0);
  assert.equal(s.avgChurnRisk, null, "no scored customers → null, not NaN");
  assert.equal(s.totalPredictedClv, 0);
  assert.equal(s.totalSpend, 0);
});
