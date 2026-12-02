import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let settings: typeof import("@/lib/settings");
let companies: typeof import("@/lib/crm/companies");
let plugins: typeof import("@/lib/plugins");
let cache: typeof import("@/lib/cache");

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("@/lib/settings");
  companies = await import("@/lib/crm/companies");
  plugins = await import("@/lib/plugins");
  cache = await import("@/lib/cache");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({}); // clears the settings cache
  await pg.query(
    `INSERT INTO customer_contact (customer_key, company) VALUES ('a@acme.com', 'Acme Clinic')`,
  );
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, source) VALUES ('a@acme.com', 'a@acme.com', 'woo')`,
  );
  await pg.query(
    `INSERT INTO woo_orders (id, number, status, total, total_tax, email_normalized, date_created)
     VALUES (7, '1007', 'completed', 120.00, 20.00, 'a@acme.com', now() - interval '3 days')`,
  );
  await pg.query(`INSERT INTO tasks (customer_key, title, status, created_by) VALUES ('a@acme.com', 'call back', 'open', 1)`);
});

test("the company activity feed leaves its order arm out when asked, and keeps it by default", async () => {
  const on = await companies.getCompanyInsights("Acme Clinic");
  assert.ok(on.activity.some((e) => e.kind === "order"), "store on keeps order events");
  assert.ok(on.activity.some((e) => e.kind === "task"));

  const off = await companies.getCompanyInsights("Acme Clinic", { orders: false });
  assert.ok(!off.activity.some((e) => e.kind === "order"), "no order events without the store");
  assert.ok(off.activity.some((e) => e.kind === "task"), "tasks, notes, deals and messages stay");
});

test("the notifications feed leaves orders out while the store is off", async () => {
  const pulse = await import("@/lib/analytics/pulse");
  assert.ok((await pulse.storeActivityFeed(30, undefined, true)).some((e) => e.kind === "order"));
  assert.ok(!(await pulse.storeActivityFeed(30, undefined, false)).some((e) => e.kind === "order"));
});

test("the bell route asks the store switch before it asks the role", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync("src/app/api/activity/route.ts", "utf8");
  assert.match(src, /\(await isStoreOn\(\)\)\s*&&\s*canSeeCommerce\(/);
  // and the switch itself reads off as expected
  await settings.setPluginEnabled("store", false);
  try {
    assert.equal(await plugins.isStoreOn(), false);
  } finally {
    await settings.setPluginEnabled("store", true);
    cache.bustCache?.("company");
  }
});
