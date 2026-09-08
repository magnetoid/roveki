import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Regression tests for the 2026-07-10 full-app bug sweep:
 *  #1 storeActivityFeed 500'd for commerce-blind roles (ORDER BY ts with no
 *     `ts` alias when the order arm is omitted).
 *  #3 enrollments stranded on a terminal blocking action were skipped by every
 *     future tick (recoverBlockedEnrollments sweep).
 *  #4 inbound dedup TOCTOU — the partial unique index + onConflictDoNothing
 *     make a raced duplicate a no-op instead of a second row.
 *  #5 campaign batches now honour a per-row deadline, reverting the unprocessed
 *     remainder to `pending` instead of overrunning the function budget.
 *
 * Runs against the REAL migration-backed schema (shared fixture) instead of
 * hand-rolled table stubs — the messages_inbound_external_uq partial unique
 * index that backs #4 is now the shipped one, not a copy that could drift.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let pulse: typeof import("./analytics/pulse");
let inbound: typeof import("./messaging/inbound");
let autoEngine: typeof import("./automation/engine");
let campEngine: typeof import("./campaigns/engine");

before(async () => {
  ({ pg } = await installTestDb());
  pulse = await import("./analytics/pulse");
  inbound = await import("./messaging/inbound");
  autoEngine = await import("./automation/engine");
  campEngine = await import("./campaigns/engine");
});

beforeEach(async () => {
  await resetTestDb();
});

after(teardownTestDb);

/* ------------------------- #1 activity feed 500 ------------------------- */

test("storeActivityFeed works WITHOUT the order arm (commerce-blind roles)", async () => {
  await pg.query(`INSERT INTO notes (author_id, body) VALUES (1, 'hello note')`);
  await pg.query(`INSERT INTO tasks (title, created_by) VALUES ('call back', 1)`);
  await pg.query(`INSERT INTO woo_orders (id, number, status, date_created) VALUES (1, '1001', 'processing', now())`);
  // Regression: this threw `column "ts" does not exist` before the fix.
  const noOrders = await pulse.storeActivityFeed(10, undefined, false);
  assert.ok(noOrders.length >= 2);
  assert.ok(noOrders.every((r) => r.kind !== "order"), "order rows must be omitted for commerce-blind viewers");
  const withOrders = await pulse.storeActivityFeed(10, undefined, true);
  assert.ok(withOrders.some((r) => r.kind === "order"));
});

/* --------------------- #4 inbound dedup race backstop -------------------- */

test("storeInbound is idempotent per provider message id, and the unique index guards the race window", async () => {
  const first = await inbound.storeInbound({ channel: "sms", from: "+15550001111", body: "hello", externalId: "SM123" });
  const second = await inbound.storeInbound({ channel: "sms", from: "+15550001111", body: "hello", externalId: "SM123" });
  assert.equal(second.id, first.id, "same MessageSid must resolve to the same row");
  const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE external_id = 'SM123'`);
  assert.equal(rows[0].n, 1);
  // The TOCTOU window itself (both callers past the SELECT) is closed by the
  // index: a raw duplicate insert — what the loser of the race would attempt —
  // is rejected, and storeInbound's onConflictDoNothing turns that into a no-op.
  await assert.rejects(
    pg.query(`INSERT INTO messages (channel, direction, body, external_id) VALUES ('sms', 'in', 'dup', 'SM123')`),
  );
});

/* ------------------ #3 stranded blocked enrollments sweep ---------------- */

test("recoverBlockedEnrollments resumes an enrollment whose blocking action went terminal", async () => {
  await pg.query(
    `INSERT INTO automations (id, name, trigger, steps, created_by)
     VALUES (7, 'test', '{}'::jsonb, '[{"kind":"send_message"},{"kind":"wait"}]'::jsonb, 1)`,
  );
  await pg.query(`INSERT INTO automation_actions (id, automation_id, enrollment_id, customer_key, step_index, kind, payload, status)
                  VALUES (900, 7, 1, 'kim@clinic.com', 0, 'send', '{}'::jsonb, 'failed')`);
  await pg.query(`INSERT INTO automation_enrollments (id, automation_id, customer_key, status, current_step_index, blocked_action_id)
                  VALUES (1, 7, 'kim@clinic.com', 'enrolled', 0, 900)`);
  const n = await autoEngine.recoverBlockedEnrollments();
  assert.equal(n, 1);
  const { rows } = await pg.query<{ blocked_action_id: number | null; current_step_index: number; status: string }>(
    `SELECT blocked_action_id, current_step_index, status FROM automation_enrollments WHERE id = 1`,
  );
  assert.equal(rows[0].blocked_action_id, null, "the block must be cleared");
  assert.equal(rows[0].current_step_index, 1, "cursor advances past the blocked step");
  assert.equal(rows[0].status, "enrolled");
  // A still-pending approval must NOT be touched.
  await pg.query(`INSERT INTO automation_actions (id, automation_id, enrollment_id, customer_key, step_index, kind, payload, status)
                  VALUES (901, 7, 2, 'sam@clinic.com', 0, 'send', '{}'::jsonb, 'pending_approval')`);
  await pg.query(`INSERT INTO automation_enrollments (id, automation_id, customer_key, status, current_step_index, blocked_action_id)
                  VALUES (2, 7, 'sam@clinic.com', 'enrolled', 0, 901)`);
  assert.equal(await autoEngine.recoverBlockedEnrollments(), 0);
});

/* ----------------- #5 campaign per-row deadline + revert ------------------ */

test("processClaimed past its deadline reverts the unprocessed remainder to pending", async () => {
  const patches: Array<{ id: number; status: string }> = [];
  const deps = {
    now: () => new Date(),
    canContact: async () => ({ ok: true }),
    resolveRecipient: async () => "a@b.com",
    renderContent: async () => ({ subject: "s", body: "b" }),
    send: async () => ({ ok: true }),
    updateSend: async (id: number, patch: { status: string }) => {
      patches.push({ id, status: patch.status });
    },
    sleep: async () => {},
    deadlineAt: Date.now() - 1, // already out of budget
  };
  const rows = [
    { id: 1, customerKey: "a@x.com", variant: null },
    { id: 2, customerKey: "b@x.com", variant: null },
    { id: 3, customerKey: "c@x.com", variant: null },
  ];
  const counts = await campEngine.processClaimed("email", rows, deps as never);
  assert.deepEqual(counts, { sent: 0, failed: 0, skipped: 0 }, "nothing may be sent past the deadline");
  assert.deepEqual(
    patches,
    [
      { id: 1, status: "pending" },
      { id: 2, status: "pending" },
      { id: 3, status: "pending" },
    ],
    "every claimed-but-unprocessed row reverts to pending",
  );
  // And with headroom, the same rows all send.
  patches.length = 0;
  const ok = await campEngine.processClaimed("email", rows, { ...deps, deadlineAt: Date.now() + 60_000 } as never);
  assert.equal(ok.sent, 3);
});
