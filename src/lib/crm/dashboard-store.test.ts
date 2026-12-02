import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let dashboard: typeof import("@/lib/crm/dashboard");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  dashboard = await import("@/lib/crm/dashboard");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // The settings read is cached in-process; an empty merge clears it.
  await settings.mergeCredentials({});
  await db.insert(schema.customerMetrics).values([
    { customerKey: "late@x.com", source: "woo", totalSpent: "900", reorderStatus: "overdue" },
    {
      customerKey: "vip@x.com", source: "woo", totalSpent: "5000", lifecycleStage: "At-Risk",
      frequencyBand: "frequent_vip",
    },
    { customerKey: "new@x.com", source: "woo", totalSpent: "40", firstOrderAt: new Date() },
  ]);
});

test("with the store off, My Day carries no store lists or counts", async () => {
  const on = await dashboard.getDashboard(1, true);
  assert.ok(on.dueReorder.length > 0, "store on keeps due-to-reorder");
  assert.ok(on.atRiskVips.length > 0, "store on keeps at-risk VIPs");
  assert.ok(on.unassigned.length > 0, "store on keeps unassigned high-value");
  assert.ok(on.newCustomers.length > 0, "store on keeps new customers");
  assert.ok(on.counts.dueReorder > 0 && on.counts.atRisk > 0);

  await settings.setPluginEnabled("store", false);
  const off = await dashboard.getDashboard(1, true);
  for (const k of ["dueReorder", "atRiskVips", "unassigned", "recentOrders", "newCustomers", "abandoned"] as const) {
    assert.deepEqual(off[k], [], `${k} must be empty`);
  }
  assert.equal(off.counts.dueReorder, 0);
  assert.equal(off.counts.atRisk, 0);
});
