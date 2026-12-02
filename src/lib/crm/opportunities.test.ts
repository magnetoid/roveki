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

/** A contact whose order data would trip every store-derived prompt. */
function storeHeavyProfile(): CustomerProfile {
  const recent = new Date(Date.now() - 10 * 86_400_000).toISOString();
  return {
    summary: {
      frequencyBand: "one_time",
      rfmSegment: "Champions",
      recencyDays: 90,
      mScore: 5,
      lifecycleStage: "Lapsed",
      reorderStatus: "overdue",
      predictedNextOrderAt: null,
      medianInterpurchaseDays: 30,
      paidOrdersCount: 1,
      ownerUserId: null,
    },
    orders: [{ status: "refunded", refundedTotal: "20", dateCreated: recent }],
    products: [{ dueStatus: "overdue", productName: "Serum", productId: 1 }],
    profitability: { marginPct: 10 },
  } as unknown as CustomerProfile;
}

const STORE_TITLES = [
  "Reorder overdue", "Reorder due soon", "High-value customer at risk", "Lapsed VIP — win back",
  "Lapsed — win back", "One-time buyer", "VIP quiet 45+ days", "High spend, low recent activity",
  "Repeated issues", "Recent issue", "Low margin",
];

test("with the store on, order data drives the store prompts", () => {
  const titles = computeOpportunities(storeHeavyProfile(), [], 0, true).map((o) => o.title);
  for (const t of ["Reorder overdue", "Lapsed VIP — win back", "Recent issue", "Low margin"]) {
    assert.ok(titles.includes(t), `expected "${t}" with the store on`);
  }
});

test("with the store off, only the prompts that need no order data remain", () => {
  const out = computeOpportunities(storeHeavyProfile(), ["Roveki prospect"], 2, false);
  const titles = out.map((o) => o.title);
  for (const t of STORE_TITLES) assert.ok(!titles.includes(t), `"${t}" must not show with the store off`);
  assert.deepEqual(titles.sort(), ["No account manager", "Potential Roveki customer", "Repeated complaints"]);
});

test("the store defaults to on", () => {
  const titles = computeOpportunities(storeHeavyProfile(), []).map((o) => o.title);
  assert.ok(titles.includes("Reorder overdue"));
});
