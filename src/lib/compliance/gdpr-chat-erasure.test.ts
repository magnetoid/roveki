// → src/lib/compliance/gdpr-chat-erasure.test.ts (audit 2026-07-24 #3/#9/#24)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (#3): anonymous live-chat messages carry customer_key=NULL,
 * channel='chat', a session_id and PII in the body but NO from/to address, so
 * gdprDelete's key + identifier sweeps all missed them — only the chat_sessions
 * row was deleted, orphaning the transcript forever while erasure reported
 * complete. Also (#24) conversation_states are erased but were not disclosed in
 * the SAR export. Both must satisfy export ⊇ erasure.
 */

const SUBJECT = "chatty@example.com";

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let gdpr: typeof import("@/lib/compliance/gdpr");
let eq: typeof import("drizzle-orm").eq;
let and: typeof import("drizzle-orm").and;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  gdpr = await import("@/lib/compliance/gdpr");
  ({ eq, and } = await import("drizzle-orm"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

async function seedAnonymousChat() {
  const [s] = await db
    .insert(schema.chatSessions)
    .values({ token: "tok-1", customerKey: null, visitorEmail: SUBJECT })
    .returning({ id: schema.chatSessions.id });
  await db.insert(schema.messages).values({
    channel: "chat",
    direction: "in",
    sessionId: s.id,
    body: "my medical condition is sensitive",
    status: "received",
    customerKey: null,
  });
  return s.id;
}

test("#3: gdprDelete removes orphaned anonymous chat messages (not just the session)", async () => {
  const sessionId = await seedAnonymousChat();
  const before = await db.select().from(schema.messages).where(eq(schema.messages.sessionId, sessionId));
  assert.equal(before.length, 1, "seeded one chat message");

  await gdpr.gdprDelete(SUBJECT);

  const remaining = await db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.channel, "chat"), eq(schema.messages.sessionId, sessionId)));
  assert.equal(remaining.length, 0, "the PII chat message body is gone");
  const sessions = await db.select().from(schema.chatSessions);
  assert.equal(sessions.length, 0, "the session is gone too");
});

test("#3: the SAR export discloses anonymous chat message bodies", async () => {
  await seedAnonymousChat();
  const bundle = (await gdpr.gdprExport(SUBJECT)) as Record<string, unknown>;
  const chat = bundle.chatMessages as Array<{ body: string }>;
  assert.ok(Array.isArray(chat) && chat.length === 1, "chatMessages disclosed");
  assert.match(chat[0].body, /medical condition/, "the actual body is disclosed");
});

test("#24: conversation_states are disclosed in the SAR export (they are erased)", async () => {
  await db.insert(schema.customerMetrics).values({ customerKey: SUBJECT, email: SUBJECT, source: "manual" });
  await db.insert(schema.conversationStates).values({ kind: "customer", refKey: SUBJECT, assigneeId: 1 });
  const bundle = (await gdpr.gdprExport(SUBJECT)) as Record<string, unknown>;
  const states = bundle.conversationStates as unknown[];
  assert.ok(Array.isArray(states) && states.length === 1, "conversation state disclosed");
  // And erasure removes it (parity).
  await gdpr.gdprDelete(SUBJECT);
  const after = await db.select().from(schema.conversationStates);
  assert.equal(after.length, 0, "erased too — export ⊇ erasure holds");
});
