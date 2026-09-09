// → src/lib/omnisend/push.characterization.test.ts (A1.1, v0.5.80)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * CHARACTERIZATION of the Omnisend push path — the executable twin of ADR
 * 0008/0021. Pins, against the real schema and captured HTTP traffic:
 *  1. no pushed payload EVER contains a `channels` key (consent is never
 *     written) — anywhere, at any depth;
 *  2. writes are double-gated (configured + writeEnabled) and a disabled
 *     write switch means ZERO outgoing requests;
 *  3. dry-run performs zero HTTP calls but logs;
 *  4. the propsHash signature makes re-pushes idempotent (unchanged member =>
 *     no HTTP);
 *  5. members leaving the segment get a batched tag DELETE and their state
 *     rows removed.
 */

let push: typeof import("@/lib/omnisend/push");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

function deepHasKey(v: unknown, key: string): boolean {
  if (v == null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some((x) => deepHasKey(x, key));
  const o = v as Record<string, unknown>;
  return Object.keys(o).some((k) => k === key || deepHasKey(o[k], key));
}

async function seedSegment(opts: { pushProperties?: boolean } = {}) {
  await db.insert(schema.segments).values({
    slug: "test-seg",
    name: "Test Segment",
    kind: "custom",
    mode: "dynamic",
    criteria: { match: "all", conditions: [] },
    omnisendTag: "seg:test-seg",
    pushEnabled: true,
    pushProperties: opts.pushProperties ?? true,
  });
  const [seg] = await db.select({ id: schema.segments.id }).from(schema.segments);
  for (const [i, email] of ["a@x.com", "b@x.com"].entries()) {
    await db.insert(schema.customerMetrics).values({
      customerKey: email,
      email,
      firstName: `F${i}`,
      lastName: `L${i}`,
      ordersCount: i + 1,
      rfmSegment: "Champions",
    });
    await db.insert(schema.segmentMembers).values({ segmentId: seg.id, customerKey: email });
  }
  return seg.id;
}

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

test("ADR 0008: pushed payloads NEVER contain a channels key, at any depth", async () => {
  const segId = await seedSegment();
  const r = await push.pushSegment(segId);
  assert.equal(r.tagsAdded, 2);
  assert.ok(stub.calls.length >= 2, "two contact upserts went out");
  for (const c of stub.calls) {
    assert.equal(deepHasKey(c.body, "channels"), false, `channels key in ${c.method} ${c.url}`);
  }
  // Payload shape pin: identifiers + tags, name fields, namespaced props.
  const first = stub.calls.find((c) => /contacts$/.test(c.url.replace(/\?.*$/, "")));
  assert.ok(first, "a contact upsert was captured");
  const body = first.body as Record<string, unknown>;
  assert.deepEqual(body.identifiers, [{ type: "email", id: "a@x.com" }]);
  assert.deepEqual(body.tags, ["seg:test-seg"]);
  assert.ok(deepHasKey(body, "roveki_rfm_segment"), "namespaced custom properties present");
});

test("write switch OFF => throws and ZERO outgoing requests", async () => {
  const segId = await seedSegment();
  await settings.mergeCredentials({ omnisendWriteEnabled: false });
  await assert.rejects(() => push.pushSegment(segId), /write is disabled/i);
  assert.equal(stub.calls.length, 0, "no HTTP with write disabled");
});

test("pushAllEnabled with write OFF is a silent no-op (hard stop)", async () => {
  await seedSegment();
  await settings.mergeCredentials({ omnisendWriteEnabled: false });
  const r = await push.pushAllEnabled();
  assert.deepEqual(r, { segments: 0, results: [] });
  assert.equal(stub.calls.length, 0);
});

test("dry run: zero HTTP, but the push is logged", async () => {
  const segId = await seedSegment();
  const r = await push.pushSegment(segId, { dryRun: true });
  assert.equal(r.toAdd, 2);
  assert.equal(stub.calls.length, 0);
  const log = await db.select().from(schema.omnisendPushLog);
  assert.equal(log.length, 1);
  assert.equal(log[0].action, "dry_run");
});

test("idempotent re-push: unchanged members produce ZERO HTTP on the second run", async () => {
  const segId = await seedSegment();
  await push.pushSegment(segId);
  const firstRunCalls = stub.calls.length;
  stub.calls.length = 0;
  const r2 = await push.pushSegment(segId);
  assert.ok(firstRunCalls >= 2);
  assert.equal(r2.toAdd, 0);
  assert.equal(r2.toRefresh, 0, "matching propsHash skips the refresh");
  assert.equal(stub.calls.length, 0, "no HTTP for an unchanged segment");
});

test("member leaves segment => batched tag DELETE + state row removed", async () => {
  const segId = await seedSegment();
  await push.pushSegment(segId);
  stub.calls.length = 0;
  const { eq } = await import("drizzle-orm");
  await db
    .delete(schema.segmentMembers)
    .where(eq(schema.segmentMembers.customerKey, "b@x.com"));
  const r = await push.pushSegment(segId);
  assert.equal(r.toRemove, 1);
  assert.equal(r.tagsRemoved, 1);
  const del = stub.calls.find((c) => c.method === "DELETE");
  assert.ok(del, "a DELETE tags call went out");
  assert.deepEqual((del.body as { tags: string[] }).tags, ["seg:test-seg"]);
  const state = await db.select().from(schema.omnisendPushState);
  assert.equal(state.length, 1, "only the remaining member keeps push state");
});

test("S6: a leaver with NULL contactId is looked up by email and still untagged", async () => {
  const segId = await seedSegment();
  const { eq } = await import("drizzle-orm");
  // Simulate historical push state: one row with a known contact id, one row
  // pushed before ids were captured (NULL) — and both have left the segment.
  await db.delete(schema.segmentMembers).where(eq(schema.segmentMembers.segmentId, segId));
  await db.insert(schema.omnisendPushState).values([
    { segmentId: segId, customerKey: "a@x.com", contactId: "c-a", pushedAt: new Date(), propsHash: "h" },
    { segmentId: segId, customerKey: "b@x.com", contactId: null, pushedAt: new Date(), propsHash: "h" },
  ]);
  stub.routes.unshift({
    match: /contacts\?.*email=/,
    reply: { json: { contacts: [{ contactID: "c-b" }] } },
  });
  const r = await push.pushSegment(segId);
  assert.equal(r.toRemove, 2);
  assert.equal(r.tagsRemoved, 2, "BOTH leavers untagged — the NULL-id one via email lookup");
  const del = stub.calls.find((c) => c.method === "DELETE");
  assert.ok(del, "a DELETE tags call went out");
  assert.deepEqual((del.body as { contactIDs: string[] }).contactIDs.sort(), ["c-a", "c-b"]);
  const state = await db.select().from(schema.omnisendPushState);
  assert.equal(state.length, 0, "both state rows cleared after successful removal");
});

test("S6: tag rename strips the old tag and re-tags every member (props off)", async () => {
  const segId = await seedSegment({ pushProperties: false });
  await push.pushSegment(segId);
  const { eq } = await import("drizzle-orm");
  await db.update(schema.segments).set({ omnisendTag: "vip" }).where(eq(schema.segments.id, segId));
  stub.calls.length = 0;
  const r = await push.pushSegment(segId);
  // Old tag removed from everyone previously pushed…
  const del = stub.calls.find((c) => c.method === "DELETE");
  assert.ok(del, "old-tag DELETE went out");
  assert.deepEqual((del.body as { tags: string[] }).tags, ["seg:test-seg"]);
  assert.equal((del.body as { contactIDs: string[] }).contactIDs.length, 2);
  // …and every member re-upserted carrying the NEW tag, even with props off.
  assert.equal(r.toRefresh, 2, "tag change makes every member due a refresh");
  const upserts = stub.calls.filter((c) => c.method === "POST" && /contacts$/.test(c.url.replace(/\?.*$/, "")));
  assert.equal(upserts.length, 2);
  for (const u of upserts) assert.deepEqual((u.body as { tags: string[] }).tags, ["vip"]);
  const [seg] = await db.select().from(schema.segments).where(eq(schema.segments.id, segId));
  assert.equal(seg.lastPushedTag, "vip");
});

test("#6: a 'Do not contact' member is tagged but NO Omnisend event is fired for them", async () => {
  const segId = await seedSegment();
  const { eq } = await import("drizzle-orm");
  // Enable event firing on the segment, and mark a@x.com do-not-contact.
  await db.update(schema.segments).set({ pushEvent: "reactivate" }).where(eq(schema.segments.id, segId));
  await db.insert(schema.customerTags).values({ customerKey: "a@x.com", tag: "Do not contact", createdBy: 1 });

  const r = await push.pushSegment(segId);

  // Both are still tagged (tagging is metadata, not contact)…
  assert.equal(r.tagsAdded, 2);
  const eventPosts = stub.calls.filter((c) => c.method === "POST" && /\/events\b/.test(c.url));
  const emails = eventPosts.map((c) => (c.body as { email?: string }).email);
  assert.ok(!emails.includes("a@x.com"), "no event fired for the do-not-contact member");
  assert.ok(emails.includes("b@x.com"), "the contactable member still gets the event");
  assert.equal(r.eventsSent, 1, "exactly one event sent");
});

test("S6: deleteSegment removes the tag from every pushed contact", async () => {
  const segId = await seedSegment();
  await push.pushSegment(segId);
  stub.calls.length = 0;
  const service = await import("@/lib/segments/service");
  await service.deleteSegment(segId);
  const del = stub.calls.find((c) => c.method === "DELETE");
  assert.ok(del, "delete cleans up the Omnisend tag");
  assert.deepEqual((del.body as { tags: string[] }).tags, ["seg:test-seg"]);
  assert.equal((del.body as { contactIDs: string[] }).contactIDs.length, 2);
  const state = await db.select().from(schema.omnisendPushState);
  assert.equal(state.length, 0, "push state rows cleaned up with the segment");
  const segs = await db.select().from(schema.segments);
  assert.equal(segs.length, 0);
});
