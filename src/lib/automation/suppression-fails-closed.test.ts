import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * FAILING TO WORK OUT WHO MUST NOT BE MESSAGED IS NOT PERMISSION TO MESSAGE
 * EVERYONE.
 *
 * The tick builds one suppression set per automation. When that query threw, the
 * catch logged and stored nothing — and the lookup that consumes it ends in
 * `?? false`, which reads as "nobody matches the suppression rule". Every due
 * enrollment then advanced and got its next message, including the people the
 * exit rule existed to pull out. The builder still showed the rule as On; the
 * only trace was one console line.
 *
 * It is not a transient-only risk. matchingKeys() throws deterministically on
 * `Unknown segment field`, so a rule saved against a field that was later
 * renamed throws on EVERY tick — the guardrail permanently off, silently.
 *
 * These tests drive the real runDueAutomations against a real database, because
 * the defect lives in the wiring between the catch and the default, and no
 * amount of reading the source made it visible for however long it shipped.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let engine: typeof import("./engine");

before(async () => {
  ({ pg } = await installTestDb());
  engine = await import("./engine");
});
after(teardownTestDb);
beforeEach(resetTestDb);

/** A criteria object that makes buildWhere throw — the renamed-field case. */
const BROKEN_CRITERIA = { match: "all", conditions: [{ field: "field_that_was_renamed", op: "eq", value: "x" }] };
/** A criteria object that evaluates fine and matches nobody. */
const WORKING_CRITERIA = { match: "all", conditions: [{ field: "hasTag", op: "hasTag", tag: "nobody-has-this" }] };

const CUSTOMER = "ada@example.com";

async function seedCustomer() {
  // The engine attributes everything it does to the first active admin and
  // returns immediately if there isn't one, so this is a precondition, not
  // decoration — without it every assertion below would pass vacuously on a
  // tick that did nothing at all.
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active)
     VALUES (1, 'admin@example.com', 'admin@example.com', 'x', 'Admin', 'admin', true)
     ON CONFLICT (id) DO NOTHING`,
  );
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count) VALUES ($1, 'manual', $1, 1)`,
    [CUSTOMER],
  );
}

/**
 * An enabled auto-send automation with one email step, one enrollment already
 * due, and whichever rule the test wants. Returns the automation id.
 */
async function seedAutomation(rule: { goal?: unknown; exitRule?: unknown }): Promise<number> {
  const steps = [{ id: "s1", kind: "email", subject: "Still in your basket?", body: "Come back" }];
  const { rows } = await pg.query<{ id: number }>(
    `INSERT INTO automations (name, enabled, auto_send, trigger, steps, goal, exit_rule, created_by)
     VALUES ('Abandoned basket', true, true, $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, 1)
     RETURNING id`,
    [
      JSON.stringify({ type: "manual" }),
      JSON.stringify(steps),
      rule.goal ? JSON.stringify(rule.goal) : null,
      rule.exitRule ? JSON.stringify(rule.exitRule) : null,
    ],
  );
  const id = rows[0].id;
  await pg.query(
    `INSERT INTO automation_enrollments (automation_id, customer_key, status, current_step_index, wake_at)
     VALUES ($1, $2, 'enrolled', 0, now() - interval '1 hour')`,
    [id, CUSTOMER],
  );
  return id;
}

test("a suppression rule that will not evaluate DEFERS the automation — nobody is messaged", async () => {
  await seedCustomer();
  await seedAutomation({ exitRule: { criteria: BROKEN_CRITERIA } });

  const res = await engine.runDueAutomations({ enroll: "none" });

  assert.equal(res.advanced, 0, "no enrollment may advance while the suppression rule is unknown");
  assert.ok(res.errors > 0, "and the tick must report it rather than looking idle");

  const actions = await pg.query(`SELECT id FROM automation_actions`);
  assert.equal(actions.rows.length, 0, "no message was drafted or sent");

  // Still due, untouched, so the next tick retries once the rule is fixed.
  const { rows } = await pg.query<{ status: string; current_step_index: number }>(
    `SELECT status, current_step_index FROM automation_enrollments`,
  );
  assert.equal(rows[0].status, "enrolled");
  assert.equal(rows[0].current_step_index, 0, "deferred, not consumed");
});

test("a GOAL rule that will not evaluate defers it too", async () => {
  // The goal carries the stronger promise — "never message someone after they've
  // already done the thing it was nudging them toward" — and had the identical
  // `?? false` default eight lines above the exit rule.
  await seedCustomer();
  await seedAutomation({ goal: { criteria: BROKEN_CRITERIA } });

  const res = await engine.runDueAutomations({ enroll: "none" });
  assert.equal(res.advanced, 0);
  assert.equal((await pg.query(`SELECT id FROM automation_actions`)).rows.length, 0);
});

test("a rule that evaluates FINE still advances — deferring is not the new default", async () => {
  // The other direction. A fail-closed guard that fires on healthy input would
  // stop every automation in the account, which is worse than the bug.
  await seedCustomer();
  await seedAutomation({ exitRule: { criteria: WORKING_CRITERIA } });

  const res = await engine.runDueAutomations({ enroll: "none" });
  assert.equal(res.advanced, 1, "a working suppression rule matching nobody must not block the send");
  assert.equal(res.errors, 0);
});

test("an automation with NO rules is unaffected", async () => {
  await seedCustomer();
  await seedAutomation({});
  const res = await engine.runDueAutomations({ enroll: "none" });
  assert.equal(res.advanced, 1);
  assert.equal(res.errors, 0);
});

test("the retry backoff escalates and stops", () => {
  // A failing enrollment used to retry every 15 minutes forever: no attempt
  // counter, no terminal state, and no log — the error went to `lastError`, a
  // column nothing reads. ~96 pointless attempts a day, per row, indefinitely,
  // while the stats counted those customers as healthy active enrollments.
  assert.equal(engine.advanceBackoffMs(1), 15 * 60_000);
  assert.equal(engine.advanceBackoffMs(2), 30 * 60_000);
  assert.equal(engine.advanceBackoffMs(3), 60 * 60_000);
  assert.ok(engine.advanceBackoffMs(20) <= 24 * 60 * 60_000, "capped, so it never schedules years out");
  assert.ok(engine.MAX_ADVANCE_ATTEMPTS >= 3 && engine.MAX_ADVANCE_ATTEMPTS <= 10);
});

test("an enrollment that keeps failing is parked, not retried forever", async () => {
  await seedCustomer();
  // A jump cycle — the malformed-compile case the hop budget exists for. Every
  // advance of this enrollment throws, deterministically, on every tick.
  const { rows: a } = await pg.query<{ id: number }>(
    `INSERT INTO automations (name, enabled, auto_send, trigger, steps, created_by)
     VALUES ('Broken canvas', true, true, $1::jsonb, $2::jsonb, 1) RETURNING id`,
    [
      JSON.stringify({ type: "manual" }),
      JSON.stringify([
        { id: "s1", kind: "tag", tag: "x", next: 1 },
        { id: "s2", kind: "tag", tag: "y", next: 0 },
      ]),
    ],
  );
  await pg.query(
    `INSERT INTO automation_enrollments (automation_id, customer_key, status, current_step_index, wake_at)
     VALUES ($1, $2, 'enrolled', 0, now() - interval '1 hour')`,
    [a[0].id, CUSTOMER],
  );

  const read = async () =>
    (
      await pg.query<{ status: string; exit_reason: string | null; attempts: number; wake_at: string | null }>(
        `SELECT status, exit_reason, attempts, wake_at FROM automation_enrollments`,
      )
    ).rows[0];

  // First failure: counted, backed off, still active.
  await engine.runDueAutomations({ enroll: "none" });
  let row = await read();
  assert.equal(row.attempts, 1, "the failure is counted");
  assert.equal(row.status, "enrolled");
  assert.ok(row.wake_at && new Date(row.wake_at) > new Date(), "and pushed into the future rather than retried at once");

  // Run it up to the cap. Each pass has to clear wake_at to become due again —
  // which is the point: without the counter these passes would repeat forever.
  for (let i = 0; i < engine.MAX_ADVANCE_ATTEMPTS; i++) {
    await pg.query(`UPDATE automation_enrollments SET wake_at = now() - interval '1 hour' WHERE status = 'enrolled'`);
    await engine.runDueAutomations({ enroll: "none" });
  }

  row = await read();
  assert.equal(row.status, "exited", "it must stop pretending to be an active enrollment");
  assert.equal(row.exit_reason, "failed", "and say why, so it is countable rather than invisible");
  assert.equal(row.wake_at, null, "out of the due set for good");
  assert.ok(row.attempts >= engine.MAX_ADVANCE_ATTEMPTS);
});
