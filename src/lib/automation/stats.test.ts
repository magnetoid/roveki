import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Per-step approval counters.
 *
 * The builder prints "approved", "skipped by hand" and "median wait" on a send
 * node, and each of those is a claim about a PERSON. The automation_actions
 * table records three different things that all end up looking similar:
 *
 *   - the engine auto-sending (approved_by null, claimed_at null),
 *   - a person approving, which stamps claimed_at and may still end in a
 *     suppression the engine decided on afterwards (payload.reason set),
 *   - a person skipping the draft (approved_by set, no reason).
 *
 * Getting those apart is the whole point of these columns. If they blur, the
 * canvas credits the engine's automatic sends to whoever last clicked Approve.
 */

let stats: typeof import("./stats");
let db: typeof import("@/db");

before(async () => {
  await installTestDb();
  stats = await import("./stats");
  db = await import("@/db");
});
after(async () => {
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
});

const HOUR = 3_600_000;

async function seed() {
  const client = db.getClient();
  const { rows } = await client.query<{ id: number }>(
    `insert into automations (name, trigger, steps, created_by, auto_send)
     values ('Test flow', '{"type":"manual"}'::jsonb,
             '[{"kind":"send_message","channel":"email","subject":"s","body":"b"}]'::jsonb, 1, false)
     returning id`,
  );
  const automationId = rows[0].id;

  const drafted = new Date("2026-06-01T09:00:00Z");
  const action = async (over: {
    status: string;
    approvedBy?: number | null;
    claimedAt?: Date | null;
    reason?: string | null;
    enrollmentId: number;
  }) => {
    await client.query(
      `insert into automation_actions
         (automation_id, enrollment_id, customer_key, step_index, kind, channel, payload,
          status, created_at, approved_by, claimed_at)
       values ($1, $2, $3, 0, 'send', 'email', $4::jsonb, $5, $6, $7, $8)`,
      [
        automationId,
        over.enrollmentId,
        `c${over.enrollmentId}@example.com`,
        over.reason ? JSON.stringify({ reason: over.reason }) : "{}",
        over.status,
        drafted,
        over.approvedBy ?? null,
        over.claimedAt ?? null,
      ],
    );
  };

  // 1. the engine sent it on its own — nobody approved anything
  await action({ enrollmentId: 1, status: "sent" });
  // 2 + 3. a person approved, two hours and six hours after the draft appeared
  await action({ enrollmentId: 2, status: "sent", approvedBy: 7, claimedAt: new Date(drafted.getTime() + 2 * HOUR) });
  await action({ enrollmentId: 3, status: "sent", approvedBy: 7, claimedAt: new Date(drafted.getTime() + 6 * HOUR) });
  // 4. a person skipped it from the queue
  await action({ enrollmentId: 4, status: "skipped", approvedBy: 7 });
  // 5. the engine suppressed it (unsubscribed) — a skip, but not a verdict
  await action({ enrollmentId: 5, status: "skipped", reason: "unsubscribed" });
  return automationId;
}

test("approvals are attributed to people, and the engine's own sends are not", async () => {
  const id = await seed();
  const s = await stats.getStepStats(id);
  const step = s.steps[0];
  assert.equal(step.drafted, 5, "every action row this step produced");
  assert.equal(step.sent, 3);
  assert.equal(step.approved, 2, "only the two a person claimed");
  assert.equal(step.rejected, 1, "the hand-skip, not the engine's suppression");
  assert.equal(step.skipped, 2, "both skips are still skips");
});

test("the approval wait is a median over claimed drafts, ignoring auto-sends", async () => {
  const id = await seed();
  const step = (await stats.getStepStats(id)).steps[0];
  // Claims at +2h and +6h → 4h. An auto-send counted as a 0-second wait would
  // drag this to 2h and flatter the queue.
  assert.equal(step.medianApprovalSeconds, 4 * 3600);
});

test("a step nobody has ever run reports nulls and zeros, never a fabricated wait", async () => {
  const client = db.getClient();
  const { rows } = await client.query<{ id: number }>(
    `insert into automations (name, trigger, steps, created_by)
     values ('Empty flow', '{"type":"manual"}'::jsonb, '[{"kind":"wait","unit":"days","amount":1}]'::jsonb, 1)
     returning id`,
  );
  const step = (await stats.getStepStats(rows[0].id)).steps[0];
  assert.equal(step.drafted, 0);
  assert.equal(step.approved, 0);
  assert.equal(step.rejected, 0);
  assert.equal(step.medianApprovalSeconds, null);
});
