import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * Two overlapping pushes of the same segment (e.g. the scheduled cron and a
 * manual "Push" click) must not both classify a just-promoted member as "new"
 * and each fire the segment's Omnisend event — POST /events is non-idempotent
 * (retries:0), so a double-fire runs the customer's automation twice (duplicate
 * marketing email). pushSegment now serialises per-segment with a cross-instance
 * lock; the loser skips (2026-07-25 audit, P2).
 */

let push: typeof import("@/lib/omnisend/push");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  push = await import("@/lib/omnisend/push");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  stub = installFetchStub([
    { match: /api\.omnisend\.com\/.*contacts\/tags/, reply: { json: {} } },
    { match: /api\.omnisend\.com\/.*contacts/, reply: { json: { contactID: "c-1" } } },
    { match: /api\.omnisend\.com\/.*events/, reply: { json: {} } },
  ]);
  await settings.mergeCredentials({ omnisendApiKey: "test-key", omnisendWriteEnabled: true });
});

async function seedEventSegment() {
  await db.insert(schema.segments).values({
    slug: "reactivate",
    name: "Reactivate",
    kind: "custom",
    mode: "dynamic",
    criteria: { match: "all", conditions: [] },
    omnisendTag: "seg:reactivate",
    pushEnabled: true,
    pushProperties: false,
    pushEvent: "vip_reactivation",
  });
  const [seg] = await db.select({ id: schema.segments.id }).from(schema.segments);
  // One just-promoted member, NOT yet in omnisend_push_state.
  await db.insert(schema.customerMetrics).values({ customerKey: "m@x.com", email: "m@x.com", rfmSegment: "At Risk" });
  await db.insert(schema.segmentMembers).values({ segmentId: seg.id, customerKey: "m@x.com" });
  return seg.id;
}

test("concurrent pushes of the same segment fire the event exactly once", async () => {
  const segId = await seedEventSegment();

  const [r1, r2] = await Promise.all([push.pushSegment(segId), push.pushSegment(segId)]);

  const eventCalls = stub.calls.filter((c) => /\/events\b/.test(c.url) && c.method === "POST");
  assert.equal(eventCalls.length, 1, "the Omnisend event must be POSTed exactly once across both runs");

  // Exactly one run did the work; the other was skipped by the lock.
  const eventsSent = [r1, r2].map((r) => r.eventsSent);
  assert.deepEqual(eventsSent.slice().sort(), [0, 1], "one run fires (eventsSent=1), the other is skipped (0)");
  assert.equal([r1, r2].filter((r) => r.skipped).length, 1, "exactly one run reports skipped");
});
