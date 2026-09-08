import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rfmSegmentFromScores,
  frequencyBand,
  lifecycleStage,
  predictNextOrder,
  daysUntilDue,
  reorderStatus,
  baseHealth,
  healthBaseScore,
  healthStatusOf,
  engagementHealthAdjustment,
  survivalProbability,
  churnRiskScore,
  predictedClv,
} from "./scoring";
import { defaultAnalyticsConfig as cfg } from "./config";

const DAY = 86_400_000;

test("survivalProbability: on-cadence customers are not at risk", () => {
  // recency <= median → not yet overdue → P(active) = 1.
  assert.equal(survivalProbability(20, 30, cfg), 1);
  assert.equal(survivalProbability(30, 30, cfg), 1);
});

test("survivalProbability: decays as a customer goes cycles overdue", () => {
  const oneCycle = survivalProbability(60, 30, cfg)!; // 2× median = 1 cycle late
  const threeCycles = survivalProbability(120, 30, cfg)!; // 4× median = 3 cycles late
  assert.ok(oneCycle > 0.6 && oneCycle < 0.72, `one cycle ≈0.67, got ${oneCycle}`);
  assert.ok(threeCycles > 0.25 && threeCycles < 0.35, `three cycles ≈0.30, got ${threeCycles}`);
  assert.ok(threeCycles < oneCycle);
});

test("survivalProbability: falls back to the lapsed horizon without a median", () => {
  const p = survivalProbability(365, null, cfg)!; // exp(-365/365)=e^-1
  assert.ok(Math.abs(p - Math.exp(-1)) < 1e-9);
  assert.equal(survivalProbability(null, null, cfg), null); // never ordered
});

test("churnRiskScore is 100·(1-P), clamped 0-100", () => {
  assert.equal(churnRiskScore(1), 0);
  assert.equal(churnRiskScore(0.7), 30);
  assert.equal(churnRiskScore(0), 100);
  assert.equal(churnRiskScore(null), null);
});

test("predictedClv = expected 12m orders × AOV, dampened by survival", () => {
  // On cadence (median 30 → ~12 orders/yr), P=1, AOV £100 → ~£1216.
  const healthy = predictedClv(1, 30, 12, 100);
  assert.ok(Math.abs(healthy - (365 / 30) * 100) < 0.01, `got ${healthy}`);
  // Half survival halves it.
  assert.ok(Math.abs(predictedClv(0.5, 30, 12, 100) - healthy / 2) < 0.01);
  // No AOV → 0; a tiny median is capped at 24 orders/yr.
  assert.equal(predictedClv(1, 30, 12, null), 0);
  assert.equal(predictedClv(1, 1, 0, 100), 24 * 100);
  // One-timer with no median falls back to last-year frequency.
  assert.equal(predictedClv(1, null, 2, 50), 100);
});

test("healthBaseScore maps RFM 0-15 to 0-100 with an overdue penalty", () => {
  assert.equal(healthBaseScore(5, 5, 5, "not_yet"), 100);
  assert.equal(healthBaseScore(1, 1, 1, "not_yet"), 20);
  assert.equal(healthBaseScore(5, 5, 5, "overdue"), 85); // 100 - 15
});

test("healthStatusOf bands the score and applies the VIP override", () => {
  assert.equal(healthStatusOf(80, null, null), "Healthy");
  assert.equal(healthStatusOf(60, null, null), "Needs attention");
  assert.equal(healthStatusOf(30, null, null), "At risk");
  assert.equal(healthStatusOf(10, null, null), "Churned");
  assert.equal(healthStatusOf(65, "Champions", null), "VIP");
  assert.equal(healthStatusOf(65, null, "frequent_vip"), "VIP");
  assert.equal(healthStatusOf(50, "Champions", null), "Needs attention"); // 50 < 60 VIP threshold
});

test("baseHealth clamps and returns score + status", () => {
  assert.deepEqual(
    baseHealth({ rScore: 5, fScore: 5, mScore: 5, reorderStatus: "not_yet", rfmSegment: "Champions", frequencyBand: "regular" }),
    { score: 100, status: "VIP" },
  );
  assert.deepEqual(
    baseHealth({ rScore: 1, fScore: 1, mScore: 1, reorderStatus: "not_yet", rfmSegment: "At Risk", frequencyBand: "one_time" }),
    { score: 20, status: "Churned" },
  );
});

test("rfmSegmentFromScores maps the canonical matrix", () => {
  assert.equal(rfmSegmentFromScores(5, 5, 5), "Champions");
  assert.equal(rfmSegmentFromScores(5, 1, 1), "New Customers");
  assert.equal(rfmSegmentFromScores(4, 1, 1), "Promising");
  assert.equal(rfmSegmentFromScores(3, 3, 3), "Loyal Customers");
  assert.equal(rfmSegmentFromScores(1, 1, 1), "Lost");
  assert.equal(rfmSegmentFromScores(1, 5, 5), "Can't Lose Them");
  assert.equal(rfmSegmentFromScores(2, 1, 1), "Hibernating");
  assert.equal(rfmSegmentFromScores(1, 3, 3), "At Risk");
});

test("frequencyBand uses configured cutoffs", () => {
  assert.equal(frequencyBand(1, cfg), "one_time");
  assert.equal(frequencyBand(2, cfg), "occasional");
  assert.equal(frequencyBand(3, cfg), "occasional");
  assert.equal(frequencyBand(4, cfg), "regular");
  assert.equal(frequencyBand(8, cfg), "regular");
  assert.equal(frequencyBand(9, cfg), "frequent_vip");
});

test("lifecycleStage classifies by recency/tenure", () => {
  assert.equal(lifecycleStage({ recencyDays: 5, tenureDays: 10, paidOrdersCount: 1 }, cfg), "New");
  // Rapid repeater within newDays is Active, not New.
  assert.equal(lifecycleStage({ recencyDays: 5, tenureDays: 10, paidOrdersCount: 5 }, cfg), "Active");
  assert.equal(lifecycleStage({ recencyDays: 60, tenureDays: 400, paidOrdersCount: 4 }, cfg), "Active");
  assert.equal(lifecycleStage({ recencyDays: 120, tenureDays: 400, paidOrdersCount: 4 }, cfg), "At-Risk");
  assert.equal(lifecycleStage({ recencyDays: 300, tenureDays: 400, paidOrdersCount: 4 }, cfg), "Lapsed");
  assert.equal(lifecycleStage({ recencyDays: 500, tenureDays: 600, paidOrdersCount: 4 }, cfg), "Churned");
  assert.equal(lifecycleStage({ recencyDays: null, tenureDays: null, paidOrdersCount: 0 }, cfg), "Churned");
});

test("predictNextOrder + daysUntilDue + reorderStatus", () => {
  const now = new Date("2026-06-23T00:00:00Z");
  const last = new Date(now.getTime() - 50 * DAY);
  const predicted = predictNextOrder(last, 30);
  assert.ok(predicted);
  const due = daysUntilDue(predicted, now);
  assert.equal(due, -20); // 50 days since, 30-day cycle => 20 days overdue
  assert.equal(reorderStatus(due, cfg), "overdue");

  assert.equal(predictNextOrder(null, 30), null);
  assert.equal(predictNextOrder(last, null), null);
  assert.equal(reorderStatus(3, cfg), "due_soon");
  assert.equal(reorderStatus(10, cfg), "coming_up");
  assert.equal(reorderStatus(30, cfg), "not_yet");
  assert.equal(reorderStatus(null, cfg), "unknown");
});

test("engagementHealthAdjustment is 0 when there is no Omnisend row (null status)", () => {
  // Behaviour-preserving: customers never synced must be unaffected.
  assert.equal(engagementHealthAdjustment({ status: null, omnisendUpdatedAt: null }), 0);
  assert.equal(engagementHealthAdjustment({ status: null, omnisendUpdatedAt: "2026-06-01T00:00:00Z" }), 0);
});

test("engagementHealthAdjustment penalises unsubscribed contacts", () => {
  const now = new Date("2026-06-29T00:00:00Z");
  assert.equal(engagementHealthAdjustment({ status: "unsubscribed", omnisendUpdatedAt: now, now }), -12);
});

test("engagementHealthAdjustment rewards recent activity and decays stale subscribers", () => {
  const now = new Date("2026-06-29T00:00:00Z");
  const recent = new Date(now.getTime() - 10 * 86_400_000); // 10 days ago
  const stale = new Date(now.getTime() - 200 * 86_400_000); // ~200 days ago
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: recent, now }), 5);
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: stale, now }), -5);
  // Subscribed but unknown recency → neutral.
  assert.equal(engagementHealthAdjustment({ status: "subscribed", omnisendUpdatedAt: null, now }), 0);
});
