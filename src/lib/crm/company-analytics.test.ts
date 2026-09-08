// → src/lib/crm/company-analytics.test.ts (audit #11/#21/#22)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSIONS:
 *  #11: company insights selected members by exact `company = $1` while the header
 *       aggregated case-insensitively, so the money panels were a strict subset.
 *  #21: company AOV divided paid net spend by the ALL-status order count.
 *  #22: tracking "linked to a customer" counted event ROWS, not distinct customers.
 */

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let companies: typeof import("@/lib/crm/companies");
let tracking: typeof import("@/lib/crm/tracking");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  companies = await import("@/lib/crm/companies");
  tracking = await import("@/lib/crm/tracking");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("#11: company insights count members under any casing of the company name", async () => {
  // Two contacts at the same firm, spelled differently, each with an open task.
  for (const [key, company] of [["a@x.com", "Acme Clinic"], ["b@x.com", "acme clinic"]]) {
    await db.insert(schema.customerContact).values({ customerKey: key, company });
    await db.insert(schema.customerMetrics).values({ customerKey: key, email: key, source: "manual" });
    await db.insert(schema.tasks).values({ customerKey: key, title: "call", status: "open", createdBy: 1 });
  }
  const insights = await companies.getCompanyInsights("Acme Clinic");
  assert.equal(insights.openTasks, 2, "both casings counted as the same company");
});

test("#21: getCompany exposes the PAID order count for AOV", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "c@x.com", company: "Beta Ltd" });
  await db.insert(schema.customerMetrics).values({
    customerKey: "c@x.com", email: "c@x.com", source: "woo",
    ordersCount: 5, paidOrdersCount: 3, totalSpent: "300",
  });
  const company = await companies.getCompany("Beta Ltd");
  assert.ok(company);
  assert.equal(company.orders, 5, "all-status order count still reported");
  assert.equal(company.paidOrders, 3, "paid order count available as the AOV denominator");
  // The page computes 300/3 = 100, not the understated 300/5 = 60.
});

test("#22: tracking 'identified' counts distinct customers, not event rows", async () => {
  // Three events for one customer, one for another → 2 distinct identified.
  for (const t of [
    { customerKey: "a@x.com", visitorId: "v1", type: "pageview" },
    { customerKey: "a@x.com", visitorId: "v1", type: "pageview" },
    { customerKey: "a@x.com", visitorId: "v1", type: "product_view" },
    { customerKey: "b@x.com", visitorId: "v2", type: "pageview" },
  ]) {
    await db.insert(schema.trackingEvents).values(t);
  }
  const stats = await tracking.trackingStats();
  assert.equal(stats.events, 4, "row count is total events");
  assert.equal(stats.identified, 2, "distinct identified customers, not rows");
});
