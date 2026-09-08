// → src/lib/campaigns/store.characterization.test.ts (A1.5, v0.5.84)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * CHARACTERIZATION of the campaign store's go-live path — the persistence
 * half of the send pipeline (the batch engine is covered by engine.test.ts).
 * Pins:
 *  1. scheduling freezes the audience into campaign_sends (manual lists use
 *     the hand-picked members; dynamic segments snapshot their criteria);
 *  2. a running metrics recompute BLOCKS the freeze (AudienceBusyError) —
 *     freezing mid-rebuild would lock in a near-empty audience forever;
 *  3. cancel wins: open rows flip to skipped/canceled, delivered rows stay
 *     sent, and the campaign lands "canceled";
 *  4. re-scheduling a scheduled campaign moves the clock but keeps the frozen
 *     audience (no re-materialization).
 */

let store: typeof import("@/lib/campaigns/store");
let segments: typeof import("@/lib/segments/service");
let locks: typeof import("@/lib/db-lock");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let userId: number;

async function seedCustomers(emails: string[]) {
  for (const email of emails) {
    await db.insert(schema.customerMetrics).values({
      customerKey: email,
      email,
      ordersCount: 3,
      totalSpent: "300",
      source: "woo",
    });
  }
}

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  segments = await import("@/lib/segments/service");
  locks = await import("@/lib/db-lock");
  store = await import("@/lib/campaigns/store");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  const [u] = await db
    .insert(schema.users)
    .values({ email: "m@test.dev", emailNormalized: "m@test.dev", name: "M", role: "admin", passwordHash: "x" })
    .returning({ id: schema.users.id });
  userId = u.id;
});

test("go-live freezes a hand-picked list into pending send rows", async () => {
  await seedCustomers(["vip1@x.com", "vip2@x.com", "other@x.com"]);
  const list = await segments.createSegment({ name: "VIP list", criteria: { match: "all", conditions: [] }, mode: "manual" });
  await segments.addManualMembers(list.id, ["vip1@x.com", "vip2@x.com"]);

  const id = await store.createCampaign(
    { name: "VIP note", channel: "email", segmentId: list.id, subject: "Hi", body: "<p>hi</p>" },
    userId,
  );
  const count = await store.scheduleCampaign(id, null); // send now
  assert.equal(count, 2, "only the hand-picked members are frozen");

  const sends = await db.select().from(schema.campaignSends);
  assert.deepEqual(sends.map((s) => s.customerKey).sort(), ["vip1@x.com", "vip2@x.com"]);
  assert.ok(sends.every((s) => s.status === "pending"));

  const c = await store.getCampaign(id);
  assert.equal(c?.status, "sending");
  assert.equal(c?.recipientCount, 2);
  assert.equal(c?.segmentName, "VIP list");
});

test("dynamic segments snapshot their criteria at go-live", async () => {
  await seedCustomers(["big@x.com"]);
  const seg = await segments.createSegment({
    name: "Big spenders",
    criteria: { match: "all", conditions: [{ field: "totalSpent", op: "gte", value: 100 }] },
    mode: "dynamic",
  });
  const id = await store.createCampaign(
    { name: "Spend note", channel: "email", segmentId: seg.id, subject: "S", body: "b" },
    userId,
  );
  const count = await store.scheduleCampaign(id, null);
  assert.equal(count, 1);
  const c = await store.getCampaign(id);
  assert.ok(c?.criteria, "criteria snapshot stored — later segment edits can't change this campaign");
});

test("AUDIENCE FREEZE SHIELD: a running recompute blocks go-live with AudienceBusyError", async () => {
  await seedCustomers(["vip1@x.com"]);
  const seg = await segments.createSegment({
    name: "Everyone",
    criteria: { match: "all", conditions: [{ field: "ordersCount", op: "gte", value: 1 }] },
    mode: "dynamic",
  });
  const id = await store.createCampaign(
    { name: "Blocked", channel: "email", segmentId: seg.id, subject: "S", body: "b" },
    userId,
  );
  const token = await locks.tryAcquireLock("recompute", 900);
  assert.ok(token);
  try {
    await assert.rejects(() => store.scheduleCampaign(id, null), store.AudienceBusyError);
    assert.equal((await db.select().from(schema.campaignSends)).length, 0, "nothing materialized");
    assert.equal((await store.getCampaign(id))?.status, "draft", "campaign untouched");
  } finally {
    await locks.releaseLock("recompute", token);
  }
});

test("CANCEL WINS: open rows are skipped, delivered rows stay sent", async () => {
  await seedCustomers(["vip1@x.com", "vip2@x.com"]);
  const list = await segments.createSegment({ name: "L", criteria: { match: "all", conditions: [] }, mode: "manual" });
  await segments.addManualMembers(list.id, ["vip1@x.com", "vip2@x.com"]);
  const id = await store.createCampaign(
    { name: "C", channel: "email", segmentId: list.id, subject: "S", body: "b" },
    userId,
  );
  await store.scheduleCampaign(id, new Date(Date.now() + 3_600_000)); // future → scheduled
  // Simulate one row already delivered before the cancel.
  const { eq } = await import("drizzle-orm");
  await db
    .update(schema.campaignSends)
    .set({ status: "sent", sentAt: new Date() })
    .where(eq(schema.campaignSends.customerKey, "vip1@x.com"));

  assert.equal(await store.cancelCampaign(id), true);

  const sends = await db.select().from(schema.campaignSends);
  const byKey = new Map(sends.map((s) => [s.customerKey, s]));
  assert.equal(byKey.get("vip1@x.com")?.status, "sent", "already-delivered row untouched");
  assert.equal(byKey.get("vip2@x.com")?.status, "skipped");
  assert.equal(byKey.get("vip2@x.com")?.skipReason, "canceled");
  assert.equal((await store.getCampaign(id))?.status, "canceled");
});

test("re-scheduling keeps the frozen audience — no re-materialization", async () => {
  await seedCustomers(["vip1@x.com"]);
  const list = await segments.createSegment({ name: "L", criteria: { match: "all", conditions: [] }, mode: "manual" });
  await segments.addManualMembers(list.id, ["vip1@x.com"]);
  const id = await store.createCampaign(
    { name: "C", channel: "email", segmentId: list.id, subject: "S", body: "b" },
    userId,
  );
  await store.scheduleCampaign(id, new Date(Date.now() + 3_600_000));
  // The audience grows AFTER the freeze…
  await seedCustomers(["late@x.com"]);
  await segments.addManualMembers(list.id, ["late@x.com"]);
  // …but re-scheduling only moves the clock.
  const count = await store.scheduleCampaign(id, new Date(Date.now() + 7_200_000));
  assert.equal(count, 1, "recipientCount reflects the ORIGINAL freeze");
  const sends = await db.select().from(schema.campaignSends);
  assert.deepEqual(sends.map((s) => s.customerKey), ["vip1@x.com"], "no new rows for the late joiner");
});
