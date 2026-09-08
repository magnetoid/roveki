import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";

/**
 * Deep sweep 2026-08-01: an Omnisend sync silently UNDID a GDPR erasure.
 *
 * The import builds its "we already have them" set from customer_metrics. An
 * erasure deletes that row — so the person the admin erased last week looked
 * brand new, and the next time anyone clicked Sync they were re-created with
 * name, phone, city, country and postcode. Omnisend still had them (the charter
 * forbids the app deleting them there), so the source would offer them back on
 * every sync, forever.
 *
 * The erasure journal existed the whole time and is described in the schema as
 * "the minimum needed to keep the person erased" — but it was read by exactly
 * one thing, backup restore. Nothing on the way IN consulted it.
 *
 * Not the documented WooCommerce carve-out: that one is honest because the app
 * cannot reach the shop's own copy of an order. Here the app owns the entire
 * import pipeline, so re-creating them was a choice.
 */

const ERASED = "erased.person@example.com";
const FRESH = "new.subscriber@example.com";

let subscribers: typeof import("./subscribers");
let gdpr: typeof import("@/lib/compliance/gdpr");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

const contact = (email: string) => ({
  email,
  firstName: "Jane",
  lastName: "Doe",
  phone: "07111 111111",
  city: "London",
  country: "GB",
  postalCode: "N1 1AA",
  status: "subscribed",
  identifiers: [{ type: "email", id: email, channels: { email: { status: "subscribed" } } }],
});

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  gdpr = await import("@/lib/compliance/gdpr");
  subscribers = await import("./subscribers");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ omnisendApiKey: "test-key" });
});

test("an erased person is never re-imported, even though Omnisend still has them", async () => {
  // They were here, they asked to be forgotten, they were erased.
  await db.insert(schema.customerMetrics).values({ customerKey: ERASED, email: ERASED, source: "subscriber" });
  await gdpr.gdprDelete(ERASED);
  assert.equal(
    (await db.select().from(schema.customerMetrics)).length,
    0,
    "test setup: the erasure removed the row the import checks against",
  );

  // Omnisend still holds them — it must, since the app may not write there.
  installFetchStub([
    { match: /api\.omnisend\.com/, reply: { json: { contacts: [contact(ERASED)], paging: {} } } },
  ]);
  const out = await subscribers.importOmnisendSubscribers();

  assert.equal(out.created, 0, "the sync must not resurrect them");
  assert.equal((await db.select().from(schema.customerMetrics)).length, 0, "no contact row");
  assert.equal((await db.select().from(schema.customerContact)).length, 0, "and no phone / city / postcode either");
});

test("a genuinely new subscriber is still imported", async () => {
  // The suppression must not become a blanket refusal — the import's whole job
  // is to bring in people who signed up but never ordered.
  await db.insert(schema.customerMetrics).values({ customerKey: ERASED, email: ERASED, source: "subscriber" });
  await gdpr.gdprDelete(ERASED);

  installFetchStub([
    {
      match: /api\.omnisend\.com/,
      reply: { json: { contacts: [contact(ERASED), contact(FRESH)], paging: {} } },
    },
  ]);
  const out = await subscribers.importOmnisendSubscribers();

  assert.equal(out.created, 1);
  const rows = await db.select().from(schema.customerMetrics);
  assert.deepEqual(
    rows.map((r) => r.customerKey),
    [FRESH],
  );
});

test("the suppression survives repeated syncs", async () => {
  // The failure mode is recurring, not one-off: Omnisend offers them back on
  // EVERY sync, so a fix that only held once would be no fix at all.
  await db.insert(schema.customerMetrics).values({ customerKey: ERASED, email: ERASED, source: "subscriber" });
  await gdpr.gdprDelete(ERASED);

  installFetchStub([
    { match: /api\.omnisend\.com/, reply: { json: { contacts: [contact(ERASED)], paging: {} } } },
  ]);
  await subscribers.importOmnisendSubscribers();
  await subscribers.importOmnisendSubscribers();
  await subscribers.importOmnisendSubscribers();

  assert.equal((await db.select().from(schema.customerMetrics)).length, 0);
});
