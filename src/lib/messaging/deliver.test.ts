// → src/lib/messaging/deliver.test.ts (audit E8, v0.5.123)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (audit E8): outbound sends previously called the provider FIRST and
 * inserted the messages row after — a crash or function timeout in between
 * delivered the message with no trace in the timeline (inviting a duplicate
 * resend), and the Twilio status callback could fire before any row existed.
 * deliverOutbound pins the row-first ordering: the queued record must be durable
 * before the provider is called, then promoted to sent/failed.
 */

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let deliver: typeof import("@/lib/messaging/deliver");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  deliver = await import("@/lib/messaging/deliver");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const values = () => ({
  customerKey: "cust@example.com",
  channel: "sms",
  direction: "out",
  toAddr: "+447700900123",
  body: "hello",
  userId: null,
});

async function rows() {
  return db.select().from(schema.messages);
}

test("the queued row is durable BEFORE the provider is called", async () => {
  let seenAtSendTime: { status: string; externalId: string | null }[] = [];
  const result = await deliver.deliverOutbound(values(), async () => {
    // What the provider "sees" mid-call: the record must already exist as queued.
    seenAtSendTime = (await rows()).map((r) => ({ status: r.status, externalId: r.externalId }));
    return { ok: true, id: "SM123" };
  });
  assert.equal(result.ok, true);
  assert.deepEqual(seenAtSendTime, [{ status: "queued", externalId: null }]);
  const after = await rows();
  assert.equal(after.length, 1);
  assert.equal(after[0].status, "sent");
  assert.equal(after[0].externalId, "SM123");
  assert.equal(after[0].error, null);
});

test("a provider failure result lands on the same row as failed", async () => {
  const result = await deliver.deliverOutbound(values(), async () => ({ ok: false, error: "unreachable" }));
  assert.equal(result.ok, false);
  const [row] = await rows();
  assert.equal(row.status, "failed");
  assert.equal(row.error, "unreachable");
  assert.equal(row.externalId, null);
});

test("an unexpected provider THROW still lands as failed, never a stranded 500", async () => {
  const result = await deliver.deliverOutbound(values(), async () => {
    throw new Error("socket hang up");
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "socket hang up");
  const [row] = await rows();
  assert.equal(row.status, "failed");
  assert.equal(row.error, "socket hang up");
});
