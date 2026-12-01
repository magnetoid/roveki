import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let settings: typeof import("@/lib/settings");
let aiSummary: typeof import("@/lib/crm/ai-summary");
let profile: typeof import("@/lib/crm/customer-profile");
let janus: typeof import("@/lib/janus/tools");
let records: typeof import("@/lib/janus/tools/records");
let registry: typeof import("@/lib/connectors/registry");

const KEY = "clinic@x.com";

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("@/lib/settings");
  aiSummary = await import("@/lib/crm/ai-summary");
  profile = await import("@/lib/crm/customer-profile");
  janus = await import("@/lib/janus/tools");
  records = await import("@/lib/janus/tools/records");
  registry = await import("@/lib/connectors/registry");
});
after(async () => {
  aiSummary.__resetAiComplete();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({}); // clears the settings cache
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, first_name, last_name, total_spent, orders_count, paid_orders_count, reorder_status)
     VALUES ($1, $1, 'Ada', 'Byron', 300, 2, 2, 'overdue')`,
    [KEY],
  );
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, total_tax, email_normalized, date_created)
     VALUES (1, 'completed', 120.00, 20.00, $1, now() - interval '10 days')`,
    [KEY],
  );
});

test("with the store off, the contact summary prompt carries no spend or order facts", async () => {
  const sent: string[] = [];
  aiSummary.__setAiComplete(async (prompt) => {
    sent.push(prompt);
    return { text: '{"summary":"s","nextAction":"n"}', model: "test" };
  });
  const p = await profile.getCustomerProfile(KEY);
  assert.ok(p);
  const { rows } = await pg.query<{ id: number }>(`select id from users limit 1`);
  const userId = rows[0]?.id ?? 1;
  try {
    await aiSummary.generateSummary(p, { tags: [], userId });
    for (const f of ["total_spent_ex_vat", "paid_orders", "reorder_status"]) {
      assert.ok(sent[0].includes(f), `store on sends ${f}`);
    }
    await settings.setPluginEnabled("store", false);
    await aiSummary.generateSummary(p, { tags: [], userId });
    for (const f of ["total_spent_ex_vat", "paid_orders", "reorder_status", "lifecycle_stage", "health_score", "top_products"]) {
      assert.ok(!sent[1].includes(f), `store off must not send ${f}`);
    }
  } finally {
    await settings.setPluginEnabled("store", true);
  }
});

test("janusTools leaves out the order tools while the store is off", () => {
  const off = janus.janusTools(false).map((t) => t.name);
  const on = janus.janusTools(true).map((t) => t.name);
  for (const name of [records.listOrdersTool.name, "list_lapsed_customers", "list_at_risk_vips", "overview_stats"]) {
    assert.ok(!off.includes(name), `${name} must be left out while off`);
    assert.ok(on.includes(name), `${name} stays with the store on`);
  }
  assert.deepEqual(on, janus.TOOLS.map((t) => t.name), "store on is the whole registry, in order");
});

test("store connectors are hidden from the list, not disconnected", async () => {
  await settings.mergeCredentials({ wooStoreUrl: "https://shop.example.com", wooConsumerKey: "ck_1", wooConsumerSecret: "cs_1" });
  try {
    const onIds = (await registry.listConnectorViews()).map((c) => c.id);
    for (const id of ["woocommerce", "medusa", "wordpress"]) assert.ok(onIds.includes(id as never), `${id} listed while on`);

    await settings.setPluginEnabled("store", false);
    const offIds = (await registry.listConnectorViews()).map((c) => c.id as string);
    for (const id of ["woocommerce", "medusa", "wordpress"]) assert.ok(!offIds.includes(id), `${id} hidden while off`);
    assert.equal(await settings.isWooConfigured(), true, "hiding does not disconnect");
    assert.equal((await settings.getCredentials()).wooConsumerKey, "ck_1", "credentials untouched");
  } finally {
    await settings.setPluginEnabled("store", true);
  }
});
