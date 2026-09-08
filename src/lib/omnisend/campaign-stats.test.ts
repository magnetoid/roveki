import { test } from "node:test";
import assert from "node:assert/strict";
import { toCampaignView, aggregateCampaigns } from "./campaign-stats";
import type { OmnisendCampaign } from "@/db/schema";

function row(over: Partial<OmnisendCampaign> = {}): OmnisendCampaign {
  return {
    orgId: "default",
    projectId: "default",
    id: "c1",
    name: "Spring sale",
    type: "email",
    status: "sent",
    sendDate: new Date("2026-05-01T10:00:00Z"),
    sent: 1000,
    opened: 400,
    clicked: 50,
    revenue: "1234.5600", // money() returns STRING
    syncedAt: new Date("2026-05-02T00:00:00Z"),
    ...over,
  };
}

test("toCampaignView computes open/click rates and numeric revenue", () => {
  const v = toCampaignView(row());
  assert.equal(v.id, "c1");
  assert.equal(v.sent, 1000);
  assert.equal(v.opened, 400);
  assert.equal(v.clicked, 50);
  assert.equal(v.revenue, 1234.56); // string → number
  assert.equal(v.openRate, 0.4); // 400 / 1000
  assert.equal(v.clickRate, 0.05); // 50 / 1000
});

test("toCampaignView guards null counts and zero sent (no divide-by-zero)", () => {
  const v = toCampaignView(row({ sent: 0, opened: null, clicked: null, revenue: null }));
  assert.equal(v.sent, 0);
  assert.equal(v.opened, 0);
  assert.equal(v.clicked, 0);
  assert.equal(v.revenue, 0);
  assert.equal(v.openRate, null); // sent === 0 → rate undefined
  assert.equal(v.clickRate, null);
});

test("aggregateCampaigns sums counts/revenue and rolls up account-level rates", () => {
  const agg = aggregateCampaigns([
    row({ id: "a", sent: 1000, opened: 400, clicked: 50, revenue: "100.0000" }),
    row({ id: "b", sent: 1000, opened: 200, clicked: 50, revenue: "50.0000" }),
  ]);
  assert.equal(agg.campaigns, 2);
  assert.equal(agg.sent, 2000);
  assert.equal(agg.opened, 600);
  assert.equal(agg.clicked, 100);
  assert.equal(agg.revenue, 150);
  assert.equal(agg.openRate, 0.3); // 600 / 2000
  assert.equal(agg.clickRate, 0.05); // 100 / 2000
});

test("aggregateCampaigns over an empty list yields zeros and null rates", () => {
  const agg = aggregateCampaigns([]);
  assert.equal(agg.campaigns, 0);
  assert.equal(agg.sent, 0);
  assert.equal(agg.revenue, 0);
  assert.equal(agg.openRate, null);
  assert.equal(agg.clickRate, null);
});
