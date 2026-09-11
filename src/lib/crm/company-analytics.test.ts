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
 *
 * Plus the guarantees the Company 360 redesign now draws on directly: a
 * continuous 12-month axis, a brand mix that is a true 100%, and a churn
 * average that can state its own denominator.
 */

/** The London month the revenue spine must end on, as the SQL spells it. */
function currentLondonMonth(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")!.value;
  const month = parts.find((p) => p.type === "month")!.value;
  return `${year}-${month}`;
}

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

test("revenue by month is 12 continuous buckets, so a quiet month is a zero bar not a missing one", async () => {
  // One contact, one paid order this month. A bare GROUP BY would return a
  // single row, and a 12-bar strip drawn from it would label that bar "Sep 25".
  await db.insert(schema.customerContact).values({ customerKey: "d@x.com", company: "Spine Clinic" });
  await db.insert(schema.customerMetrics).values({ customerKey: "d@x.com", email: "d@x.com", source: "woo" });
  await db.insert(schema.wooOrders).values({
    id: 9001, emailNormalized: "d@x.com", status: "completed", total: "250", dateCreated: new Date(),
  });
  // Cancelled orders are not revenue, so this one must not raise any bucket.
  await db.insert(schema.wooOrders).values({
    id: 9002, emailNormalized: "d@x.com", status: "cancelled", total: "999", dateCreated: new Date(),
  });

  const { revenueByMonth } = await companies.getCompanyInsights("Spine Clinic");
  assert.equal(revenueByMonth.length, 12, "always twelve buckets, however few months carry orders");
  assert.deepEqual(
    [...revenueByMonth].map((r) => r.month).sort(),
    revenueByMonth.map((r) => r.month),
    "oldest first",
  );
  assert.equal(new Set(revenueByMonth.map((r) => r.month)).size, 12, "no month repeated");
  assert.equal(revenueByMonth[11].month, currentLondonMonth(), "the strip ends on the current London month");
  assert.equal(revenueByMonth[11].revenue, 250, "the paid order lands in this month");
  assert.equal(revenueByMonth[11].orders, 1, "and the cancelled one is not counted");
  assert.equal(
    revenueByMonth.slice(0, 11).every((r) => r.revenue === 0 && r.orders === 0),
    true,
    "every other month is a measured zero",
  );
});

test("a company with no orders at all still gets a full, honest, empty axis", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "e@x.com", company: "Quiet Ltd" });
  const { revenueByMonth, brandMix, scoredContacts, avgChurnRisk } =
    await companies.getCompanyInsights("Quiet Ltd");
  assert.equal(revenueByMonth.length, 12);
  assert.equal(revenueByMonth.every((r) => r.revenue === 0), true);
  assert.deepEqual(brandMix, []);
  assert.equal(scoredContacts, 0);
  assert.equal(avgChurnRisk, null, "nothing scored means no average, not 0%");
});

test("brand mix folds its long tail into a real residual, so the bar is a true 100%", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "f@x.com", company: "Mix Clinic" });
  const brands = [
    { id: 1, brand: "Alpha", spend: "600" },
    { id: 2, brand: "Beta", spend: "500" },
    { id: 3, brand: "Gamma", spend: "400" },
    { id: 4, brand: "Delta", spend: "300" },
    { id: 5, brand: "Epsilon", spend: "200" },
    { id: 6, brand: "Zeta", spend: "100" },
  ];
  for (const b of brands) {
    await db.insert(schema.wooProducts).values({ id: b.id, name: `p${b.id}`, brand: b.brand });
    await db.insert(schema.customerProductStats).values({
      customerKey: "f@x.com", productId: b.id, productName: `p${b.id}`, totalSpent: b.spend,
    });
  }
  // A product with no brand set — its bucket must be named for what it is, not
  // confused with the remainder.
  await db.insert(schema.wooProducts).values({ id: 7, name: "p7", brand: null });
  await db.insert(schema.customerProductStats).values({
    customerKey: "f@x.com", productId: 7, productName: "p7", totalSpent: "50",
  });

  const { brandMix } = await companies.getCompanyInsights("Mix Clinic");
  assert.equal(brandMix.length, 5, "four named brands plus one remainder");
  assert.deepEqual(brandMix.slice(0, 4).map((b) => b.label), ["Alpha", "Beta", "Gamma", "Delta"]);
  assert.equal(brandMix[4].label, "Other (3 brands)");
  assert.equal(brandMix[4].value, 350, "Epsilon + Zeta + the unbranded line, summed — not dropped");
  assert.equal(
    brandMix.reduce((sum, b) => sum + b.value, 0),
    2150,
    "the segments sum to total product spend, so their widths are real shares",
  );
});

test("an unbranded-only account names that bucket rather than calling it a remainder", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "g@x.com", company: "Plain Ltd" });
  await db.insert(schema.wooProducts).values({ id: 20, name: "p20", brand: "" });
  await db.insert(schema.customerProductStats).values({
    customerKey: "g@x.com", productId: 20, productName: "p20", totalSpent: "75",
  });
  const { brandMix } = await companies.getCompanyInsights("Plain Ltd");
  assert.deepEqual(brandMix, [{ label: "Unbranded", value: 75 }]);
});

test("churn risk reports how many contacts it actually averaged", async () => {
  // Three members, one scored. AVG ignores the NULLs, so "70%" without the
  // denominator reads as a verdict on the whole account.
  for (const [key, risk] of [["h@x.com", 70], ["i@x.com", null], ["j@x.com", null]] as const) {
    await db.insert(schema.customerContact).values({ customerKey: key, company: "Scored Ltd" });
    await db.insert(schema.customerMetrics).values({
      customerKey: key, email: key, source: "woo", churnRisk: risk,
    });
  }
  const { avgChurnRisk, scoredContacts } = await companies.getCompanyInsights("Scored Ltd");
  assert.equal(avgChurnRisk, 70);
  assert.equal(scoredContacts, 1, "one of three — the page says so rather than implying three");
});

test("members carry the frequency band the Type column renders", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "k@x.com", company: "Band Ltd" });
  await db.insert(schema.customerMetrics).values({
    customerKey: "k@x.com", email: "k@x.com", source: "woo", frequencyBand: "frequent_vip", totalSpent: "900",
  });
  // A contact with no metrics row at all: the band is null AND the NULLS LAST
  // ordering must keep them below the spender, not above.
  await db.insert(schema.customerContact).values({ customerKey: "l@x.com", company: "Band Ltd" });

  const company = await companies.getCompany("Band Ltd");
  assert.ok(company);
  assert.equal(company.members[0].customerKey, "k@x.com", "biggest spender first");
  assert.equal(company.members[0].frequencyBand, "frequent_vip");
  assert.equal(company.members[1].frequencyBand, null, "no metrics row means no band, not a guess");
});
