import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { Automation } from "../../db/schema";
import type { AutomationStep } from "./types";

/**
 * The simulator must produce a full trace WITHOUT writing anything. It proves
 * "no writes" by construction: every mutating dep is a record-only no-op that
 * only appends to the trace (see simulate.ts). Read tables (customer_*) are
 * seeded so conditions/goal/render evaluate against real data.
 *
 * Runs on the shared real-migration fixture — every production table exists,
 * so seed INSERTs must satisfy the live schema.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let simulate: typeof import("./simulate");

function automation(steps: AutomationStep[], over: Partial<Automation> = {}): Automation {
  return {
    id: 1,
    name: "Sim",
    steps,
    canvas: null,
    goal: null,
    autoSend: true,
    trigger: { type: "manual" },
    ...over,
  } as unknown as Automation;
}

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  simulate = await import("./simulate");
});

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, email, first_name, orders_count) VALUES ('sam@x.com', 'sam@x.com', 'Sam', 1)`,
  );
  await pg.query(`INSERT INTO customer_contact (customer_key, company) VALUES ('sam@x.com', 'Sam Clinic')`);
});

after(teardownTestDb);

test("traces send → wait → condition → split → tag and completes; writes nothing", async () => {
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", subject: "Hi {name}", body: "Hello {name} at {clinic}" },
    { kind: "wait", unit: "days", amount: 3 },
    { kind: "condition", criteria: { match: "all", conditions: [{ field: "ordersCount", op: "eq", value: 1 }] }, onFalse: "skip_to_end", trueNext: 3, falseNext: -1 },
    { kind: "split", percentA: 100, trueNext: 4, falseNext: -1 },
    { kind: "add_tag", tag: "sampled", next: -1 },
  ];
  const { trace, finished } = await simulate.runSimulation(automation(steps), "sam@x.com");
  assert.equal(finished, "completed");

  const kinds = trace.map((t) => t.outcome);
  assert.ok(kinds.includes("would_send"), "send is traced");
  assert.ok(kinds.includes("waited"), "wait is traced (fast-forwarded)");
  assert.ok(kinds.includes("condition"), "condition is traced");
  assert.ok(kinds.includes("branched"), "split is traced");
  assert.ok(kinds.includes("would_tag"), "tag is traced");

  // Real render: {name}/{clinic} substituted from the seeded contact.
  const sendEntry = trace.find((t) => t.outcome === "would_send");
  assert.match(sendEntry!.renderedSubject!, /Hi Sam/);
  assert.match(sendEntry!.renderedBody!, /Hello Sam at Sam Clinic/);

  // Split forced to A (percentA 100).
  assert.equal(trace.find((t) => t.outcome === "branched")!.branch, "a");
});

test("approval-first automation reports would_await_approval and still completes", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", subject: "s", body: "b", next: -1 }];
  const { trace, finished } = await simulate.runSimulation(automation(steps, { autoSend: false }), "sam@x.com");
  assert.equal(finished, "completed");
  assert.ok(trace.some((t) => t.outcome === "would_await_approval"));
});

test("a contact who already meets the goal exits as a conversion before any step", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", subject: "s", body: "b" }];
  const goal = { criteria: { match: "all" as const, conditions: [{ field: "ordersCount" as const, op: "eq" as const, value: 1 }] } };
  const { trace, finished } = await simulate.runSimulation(automation(steps, { goal }), "sam@x.com");
  assert.equal(finished, "goal_exit");
  assert.ok(!trace.some((t) => t.outcome === "would_send"), "goal exit pre-empts the send");
  assert.equal(trace[trace.length - 1].outcome, "goal_exit");
});
