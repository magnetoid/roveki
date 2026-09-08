// → src/lib/crm/merge-conversations.test.ts (audit C1, v0.5.117)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (audit C1): conversation_states / conversation_reads key threads by
 * (kind='customer', ref_key = customer_key) — ref_key, not customer_key, so the
 * merge's customer_key sweeps skipped them. A merged contact's thread reappeared
 * OPEN, UNASSIGNED and UNREAD because the loser's workflow rows stayed on the
 * dead key. Pins the fold semantics:
 *  - state: open wins; winner's assignee kept, loser's adopted when winner has none;
 *  - reads: per-user watermark keeps the EARLIER time when both sides exist
 *    (conservative — may re-show something read, never hides an unseen message);
 *  - loser rows are gone afterwards (merge + GDPR both).
 */

let merge: typeof import("@/lib/crm/merge");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let userA: number;
let userB: number;

async function seedContact(key: string) {
  await db.insert(schema.customerMetrics).values({ customerKey: key, email: key, source: "manual" });
}

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  merge = await import("@/lib/crm/merge");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  const users = await db
    .insert(schema.users)
    .values([
      { email: "a@staff.dev", emailNormalized: "a@staff.dev", name: "A", role: "admin", passwordHash: "x" },
      { email: "b@staff.dev", emailNormalized: "b@staff.dev", name: "B", role: "sales", passwordHash: "x" },
    ])
    .returning({ id: schema.users.id });
  [userA, userB] = [users[0].id, users[1].id];
});

test("merge folds conversation state: open wins, assignee adopted, loser rows gone", async () => {
  await seedContact("loser@x.com");
  await seedContact("winner@x.com");
  // Winner's side was marked done; loser's side is OPEN and assigned to B.
  await db.insert(schema.conversationStates).values([
    { kind: "customer", refKey: "winner@x.com", doneAt: new Date("2026-07-01T10:00:00Z"), assigneeId: null },
    { kind: "customer", refKey: "loser@x.com", doneAt: null, assigneeId: userB },
  ]);
  // User A read both sides (loser earlier); user B read only the loser's side.
  await db.insert(schema.conversationReads).values([
    { userId: userA, kind: "customer", refKey: "winner@x.com", lastReadAt: new Date("2026-07-02T10:00:00Z") },
    { userId: userA, kind: "customer", refKey: "loser@x.com", lastReadAt: new Date("2026-07-01T10:00:00Z") },
    { userId: userB, kind: "customer", refKey: "loser@x.com", lastReadAt: new Date("2026-07-01T12:00:00Z") },
  ]);

  await merge.mergeContacts("loser@x.com", "winner@x.com", userA);

  const states = await db.select().from(schema.conversationStates);
  assert.equal(states.length, 1, "exactly one state row survives");
  assert.equal(states[0].refKey, "winner@x.com");
  assert.equal(states[0].doneAt, null, "open side wins — merged thread surfaces as open");
  assert.equal(states[0].assigneeId, userB, "loser's assignee adopted when winner had none");

  const reads = await db.select().from(schema.conversationReads);
  const byUser = new Map(reads.map((r) => [r.userId, r]));
  assert.equal(reads.length, 2, "one watermark per user, none left on the dead key");
  assert.ok(reads.every((r) => r.refKey === "winner@x.com"));
  assert.equal(
    byUser.get(userA)?.lastReadAt?.toISOString(),
    "2026-07-01T10:00:00.000Z",
    "user with both sides keeps the EARLIER watermark",
  );
  assert.equal(
    byUser.get(userB)?.lastReadAt?.toISOString(),
    "2026-07-01T12:00:00.000Z",
    "user with only the loser side is adopted",
  );
});

test("merge adopts the loser's state wholesale when the winner has none", async () => {
  await seedContact("loser@x.com");
  await seedContact("winner@x.com");
  await db.insert(schema.conversationStates).values([
    { kind: "customer", refKey: "loser@x.com", doneAt: null, assigneeId: userB },
  ]);

  await merge.mergeContacts("loser@x.com", "winner@x.com", userA);

  const states = await db.select().from(schema.conversationStates);
  assert.equal(states.length, 1);
  assert.equal(states[0].refKey, "winner@x.com");
  assert.equal(states[0].assigneeId, userB);
});

test("GDPR erasure clears the subject's conversation state + read watermarks", async () => {
  const gdpr = await import("@/lib/compliance/gdpr");
  await seedContact("subject@x.com");
  await db.insert(schema.conversationStates).values([
    { kind: "customer", refKey: "subject@x.com", doneAt: null, assigneeId: userB },
  ]);
  await db.insert(schema.conversationReads).values([
    { userId: userA, kind: "customer", refKey: "subject@x.com", lastReadAt: new Date() },
  ]);

  const out = await gdpr.gdprDelete("subject@x.com");
  assert.equal(out.conversation_states, 1);
  assert.equal(out.conversation_reads, 1);
  assert.equal((await db.select().from(schema.conversationStates)).length, 0);
  assert.equal((await db.select().from(schema.conversationReads)).length, 0);
});
