import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let settings: typeof import("@/lib/settings");
let queries: typeof import("@/lib/analytics/queries");
let cache: typeof import("@/lib/cache");

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("@/lib/settings");
  queries = await import("@/lib/analytics/queries");
  cache = await import("@/lib/cache");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  await cache.bustCache("analytics");
});

test("ordersCurrency is the orders' own currency whatever the store switch says; storeCurrency follows the switch", async () => {
  assert.equal(await queries.ordersCurrency(), null, "no orders: null, so the sync falls back to USD");
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, currency, email_normalized, date_created)
     VALUES (1, 'completed', 10, 'EUR', 'a@x.com', now())`,
  );
  await cache.bustCache("analytics");
  assert.equal(await queries.ordersCurrency(), "EUR");
  await settings.setPluginEnabled("store", false);
  try {
    assert.equal(await queries.ordersCurrency(), "EUR", "the sync's currency does not depend on the switch");
    assert.notEqual(await queries.storeCurrency(), "EUR", "display money follows the switch");
  } finally {
    await settings.setPluginEnabled("store", true);
  }
});
