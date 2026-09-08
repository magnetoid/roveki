import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * logManualCall — records a call as a channel='call' outbound message carrying
 * the outcome, optionally spawns a follow-up callback task, validates the
 * outcome, and (crucially) counts as the contact's latest outbound touch so the
 * "last contacted" column/sort/filter see it.
 *
 * Runs against the REAL migrated schema via the shared installTestDb() fixture
 * (no hand-rolled DDL). These tests are intentionally cumulative — the final
 * "latest outbound touch" case reads the messages the earlier cases logged — so
 * the DB is seeded once in before() and NOT reset between tests.
 */
let pg: PGlite;
let callLog: typeof import("./call-log");

before(async () => {
  ({ pg } = await installTestDb());
  await resetTestDb();
  callLog = await import("./call-log");
});

after(teardownTestDb);

test("logs a call as a channel='call' outbound message with the outcome; no task without a follow-up", async () => {
  const res = await callLog.logManualCall(
    { customerKey: "Kim@Clinic.com", outcome: "no_answer", note: "tried the mobile" },
    7,
  );
  assert.ok(res.messageId > 0);
  assert.equal(res.taskId, null);
  const { rows } = await pg.query<{ channel: string; direction: string; outcome: string; body: string; user_id: number; customer_key: string }>(
    "SELECT channel, direction, outcome, body, user_id, customer_key FROM messages WHERE id = $1",
    [res.messageId],
  );
  assert.equal(rows[0].channel, "call");
  assert.equal(rows[0].direction, "out");
  assert.equal(rows[0].outcome, "no_answer");
  assert.equal(rows[0].customer_key, "kim@clinic.com"); // normalized
  assert.match(rows[0].body, /No answer/);
  assert.equal(rows[0].user_id, 7);
  const tasks = await pg.query("SELECT count(*)::int AS n FROM tasks");
  assert.equal((tasks.rows[0] as { n: number }).n, 0);
});

test("a follow-up datetime creates a callback task assigned to the rep", async () => {
  const res = await callLog.logManualCall(
    { customerKey: "kim@clinic.com", outcome: "call_back", followUpAt: "2026-07-10T10:00:00.000Z", contactName: "Kim Lee" },
    7,
  );
  assert.ok(res.taskId && res.taskId > 0);
  const { rows } = await pg.query<{ type: string; assigned_user_id: number; title: string; due_at: string | null }>(
    "SELECT type, assigned_user_id, title, due_at FROM tasks WHERE id = $1",
    [res.taskId],
  );
  assert.equal(rows[0].type, "callback");
  assert.equal(rows[0].assigned_user_id, 7);
  assert.match(rows[0].title, /Call back Kim Lee/);
  assert.ok(rows[0].due_at);
});

test("an invalid outcome is rejected", async () => {
  await assert.rejects(
    () => callLog.logManualCall({ customerKey: "kim@clinic.com", outcome: "banana" }, 7),
    /outcome/i,
  );
});

test("a logged call is the contact's latest outbound touch (feeds 'last contacted')", async () => {
  const { rows } = await pg.query<{ last: string | null }>(
    "SELECT max(created_at)::text AS last FROM messages WHERE customer_key = 'kim@clinic.com' AND direction = 'out'",
  );
  assert.ok(rows[0].last, "the logged call counts as an outbound touch");
});
