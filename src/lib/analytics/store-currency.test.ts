import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let queries: typeof import("@/lib/analytics/queries");
let settings: typeof import("@/lib/settings");
let prefs: typeof import("@/lib/crm/project-preferences");
let cache: typeof import("@/lib/cache");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  prefs = await import("@/lib/crm/project-preferences");
  cache = await import("@/lib/cache");
  queries = await import("@/lib/analytics/queries");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  await cache.bustCache("analytics");
});

async function seed(currencies: string[]) {
  let id = 7000;
  for (const currency of currencies) {
    await db.insert(schema.wooOrders).values({
      id: id++, emailNormalized: "a@x.com", status: "completed", total: "10", currency, dateCreated: new Date(),
    });
  }
}

test("store on with orders: the orders' currency, as today", async () => {
  await seed(["EUR", "EUR", "USD"]);
  assert.equal(await queries.storeCurrency(), "EUR");
});

test("store on with no orders yet: the Display currency, not dollars", async () => {
  assert.equal(await queries.storeCurrency(), "GBP");
  await prefs.saveProjectPreferences({ currency: "SEK" });
  try {
    assert.equal(await queries.storeCurrency(), "SEK");
  } finally {
    await prefs.saveProjectPreferences({ currency: "GBP" });
  }
});

test("store off: the Display currency even with orders on file", async () => {
  await seed(["EUR", "EUR"]);
  await prefs.saveProjectPreferences({ currency: "RSD" });
  await settings.setPluginEnabled("store", false);
  try {
    assert.equal(await queries.storeCurrency(), "RSD");
  } finally {
    await settings.setPluginEnabled("store", true);
    await prefs.saveProjectPreferences({ currency: "GBP" });
  }
});
