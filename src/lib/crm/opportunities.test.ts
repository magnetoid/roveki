import { test } from "node:test";
import assert from "node:assert/strict";
import { computeOpportunities } from "./opportunities";
import type { CustomerProfile } from "./customer-profile";

function profile(): CustomerProfile {
  return {
    summary: {
      frequencyBand: "regular",
      rfmSegment: null,
      recencyDays: 10,
      mScore: 2,
      lifecycleStage: "Healthy",
      reorderStatus: "unknown",
      predictedNextOrderAt: null,
      medianInterpurchaseDays: 30,
      paidOrdersCount: 4,
      ownerUserId: 1,
    },
    orders: [],
    products: [],
    profitability: null,
  } as unknown as CustomerProfile;
}

test("flags repeated complaints (>=2 in 6 months) as high", () => {
  const out = computeOpportunities(profile(), [], 2);
  const hit = out.find((o) => o.title === "Repeated complaints");
  assert.ok(hit, "expected a Repeated complaints opportunity");
  assert.equal(hit!.level, "high");
  assert.match(hit!.action, /2 complaints/);
});

test("does not flag a single complaint", () => {
  const out = computeOpportunities(profile(), [], 1);
  assert.equal(out.find((o) => o.title === "Repeated complaints"), undefined);
});

test("complaintCount is optional (defaults to 0, no flag)", () => {
  const out = computeOpportunities(profile(), []);
  assert.equal(out.find((o) => o.title === "Repeated complaints"), undefined);
});
