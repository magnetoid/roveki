import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE RULE THE OWNER CHOSE, AS CODE: JANUS READS FREELY, WRITES ORDINARY THINGS,
 * AND ANYTHING RISKY WAITS FOR A PERSON.
 *
 * Janus has no approval step of its own — it calls a tool the instant it
 * decides to. So the pause cannot be a convention the tools follow; it has to be
 * the one path every call takes. That path is dispatch(). These tests use fake
 * tools on purpose: they pin the MECHANISM (a risky tool's run() is never
 * reached from here, whatever the tool is), independently of which real tools
 * exist this month.
 *
 * Two further things come from how Janus behaves, not from taste:
 *  - three error results in a row trip a breaker in Janus that blocks every
 *    Roveki tool for a minute, so an expected "no" must be a normal result;
 *  - Janus retries what looks like a failure, so "waiting for approval" must
 *    read as an answer, not as something to try again.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let dispatchMod: typeof import("./dispatch");
let types: typeof import("./tools/types");
let janusSettings: typeof import("./settings");
let settings: typeof import("@/lib/settings");
let identity: typeof import("./identity");

const calls: { tool: string; args: unknown; ctx: unknown }[] = [];

function fakeTools() {
  const read = types.defineTool({
    name: "fake_read",
    title: "Fake read",
    description: "Reads a thing.",
    risk: "read",
    input: { q: z.string() },
    example: { q: "ana" },
    summarize: (a) => `Looked up "${a.q}"`,
    run: async (a, ctx) => {
      calls.push({ tool: "fake_read", args: a, ctx });
      return { found: a.q.toUpperCase() };
    },
  });
  const write = types.defineTool({
    name: "fake_write",
    title: "Fake write",
    description: "Writes a thing.",
    risk: "write",
    input: { customerKey: z.string(), body: z.string() },
    example: { customerKey: "ana@example.com", body: "hello" },
    summarize: (a) => `Wrote to ${a.customerKey}`,
    subject: (a) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey }),
    run: async (a, ctx) => {
      calls.push({ tool: "fake_write", args: a, ctx });
      if (a.body === "boom") throw new Error("database exploded at /var/secret/path");
      if (a.body === "nope") throw new types.ToolRefusal("No such customer.");
      return { ok: true };
    },
  });
  const risky = types.defineTool({
    name: "fake_send",
    title: "Fake send",
    description: "Sends a thing.",
    risk: "risky",
    input: { customerKey: z.string(), body: z.string().min(1) },
    example: { customerKey: "ana@example.com", body: "hello" },
    summarize: (a) => `Send a message to ${a.customerKey}`,
    subject: (a) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey }),
    run: async (a, ctx) => {
      calls.push({ tool: "fake_send", args: a, ctx });
      if (a.body === "fail-at-approval") throw new types.ToolRefusal("This customer has unsubscribed.");
      return { sent: true };
    },
  });
  return { read, write, risky };
}

async function seedStaff() {
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active) VALUES
       (11, 'admin@x.com', 'admin@x.com', 'x', 'Ada Admin', 'admin', true),
       (12, 'mgr@x.com', 'mgr@x.com', 'x', 'Max Manager', 'manager', true),
       (13, 'sales@x.com', 'sales@x.com', 'x', 'Sam Sales', 'sales', true),
       (14, 'gone@x.com', 'gone@x.com', 'x', 'Old Manager', 'manager', false)`,
  );
}

const activity = async () =>
  (await pg.query<{ tool: string; risk: string; outcome: string; summary: string; proposal_id: number | null; error: string | null; customer_key: string | null }>(
    `select tool, risk, outcome, summary, proposal_id, error, customer_key from agent_activity order by id`,
  )).rows;

before(async () => {
  ({ pg } = await installTestDb());
  dispatchMod = await import("./dispatch");
  types = await import("./tools/types");
  janusSettings = await import("./settings");
  settings = await import("@/lib/settings");
  identity = await import("./identity");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  identity.__resetJanusUserCache();
  calls.length = 0;
  await seedStaff();
  const { rateLimitReset } = await import("@/lib/redis");
  for (const bucket of [dispatchMod.WRITE_BUCKET, dispatchMod.PROPOSAL_BUCKET, "janus:approval-notify"]) await rateLimitReset(bucket);
});

test("a read runs and is recorded, even though it changes nothing", async () => {
  const { read } = fakeTools();
  const r = await dispatchMod.dispatch(read, { q: "ana" });
  assert.equal(r.outcome, "ok");
  assert.deepEqual(r.body, { found: "ANA" });
  assert.deepEqual(await activity(), [
    { tool: "fake_read", risk: "read", outcome: "ok", summary: 'Looked up "ana"', proposal_id: null, error: null, customer_key: null },
  ]);
});

test("a write runs as Janus and is recorded against the customer it touched", async () => {
  const { write } = fakeTools();
  const r = await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: "hi" });
  assert.equal(r.outcome, "ok");
  const janusId = await identity.ensureJanusUser();
  assert.deepEqual(calls[0].ctx, { actorId: janusId });
  assert.equal((await activity())[0].customer_key, "ana@example.com");
});

test("read-only mode refuses writes and proposals but not reads", async () => {
  const { read, write, risky } = fakeTools();
  await janusSettings.setJanusReadOnly(true);
  const w = await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: "hi" });
  const s = await dispatchMod.dispatch(risky, { customerKey: "ana@example.com", body: "hi" });
  const r = await dispatchMod.dispatch(read, { q: "ana" });
  assert.equal(w.outcome, "refused");
  assert.equal(s.outcome, "refused");
  assert.equal(r.outcome, "ok");
  assert.deepEqual(calls.map((c) => c.tool), ["fake_read"], "a refused tool was run anyway");
  const { rows } = await pg.query(`select 1 from agent_proposals`);
  assert.equal(rows.length, 0, "read-only mode still let a proposal through");
});

test("a risky call never runs: it becomes a proposal and the approvers are told", async () => {
  const { risky } = fakeTools();
  const r = await dispatchMod.dispatch(risky, { customerKey: "ana@example.com", body: "Come back!", reason: "Lapsed 90 days, was a VIP." });
  assert.equal(r.outcome, "proposed");
  assert.equal(calls.length, 0, "the risky tool's run() was reached from the door");
  const body = r.body as { status: string; proposalId: number };
  assert.equal(body.status, "pending_approval");
  const { rows } = await pg.query<{ id: number; tool: string; title: string; payload: unknown; reason: string; status: string; customer_key: string }>(
    `select id, tool, title, payload, reason, status, customer_key from agent_proposals`,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, body.proposalId);
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].title, "Send a message to ana@example.com");
  // `reason` is Janus's note to the approver, not part of what gets executed.
  assert.deepEqual(rows[0].payload, { customerKey: "ana@example.com", body: "Come back!" });
  assert.equal(rows[0].reason, "Lapsed 90 days, was a VIP.");
  assert.equal(rows[0].customer_key, "ana@example.com");
  assert.equal((await activity())[0].outcome, "proposed");
  assert.equal((await activity())[0].proposal_id, body.proposalId);
  // Active admins and managers are told. Sales and deactivated managers are not.
  const told = (await pg.query<{ user_id: number }>(`select user_id from notifications order by user_id`)).rows.map((n) => n.user_id);
  assert.deepEqual(told, [11, 12]);
});

test("arguments that do not fit the tool are refused before anything happens", async () => {
  const { write, risky } = fakeTools();
  const a = await dispatchMod.dispatch(write, { customerKey: 42 });
  const b = await dispatchMod.dispatch(risky, { customerKey: "ana@example.com", body: "" });
  assert.equal(a.outcome, "refused");
  assert.equal(b.outcome, "refused");
  assert.equal(calls.length, 0);
  assert.equal((await pg.query(`select 1 from agent_proposals`)).rows.length, 0, "an invalid risky call was queued for a person to approve");
});

test("a tool saying no is a normal answer, and a tool breaking does not leak how", async () => {
  const { write } = fakeTools();
  const no = await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: "nope" });
  assert.equal(no.outcome, "refused");
  assert.deepEqual(no.body, { ok: false, refused: true, reason: "No such customer." });
  const broke = await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: "boom" });
  assert.equal(broke.outcome, "error");
  assert.ok(!JSON.stringify(broke.body).includes("/var/secret/path"), "an internal error message was returned to the agent");
  const rows = await activity();
  assert.equal(rows[1].outcome, "error");
  assert.match(rows[1].error ?? "", /database exploded/, "the real error must be kept for people to read");
});

test("many small writes in an hour stop: a bulk change done one at a time is still a bulk change", async () => {
  const { read, write } = fakeTools();
  const { rateLimitReset } = await import("@/lib/redis");
  await rateLimitReset(dispatchMod.WRITE_BUCKET);
  const outcomes: string[] = [];
  for (let i = 0; i < 5; i++) {
    outcomes.push((await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: `n${i}` }, { writesPerHour: 3 })).outcome);
  }
  assert.deepEqual(outcomes, ["ok", "ok", "ok", "refused", "refused"]);
  assert.equal(calls.filter((c) => c.tool === "fake_write").length, 3, "a write ran past the hourly limit");
  // Looking is never rationed by the write limit.
  assert.equal((await dispatchMod.dispatch(read, { q: "ana" }, { writesPerHour: 3 })).outcome, "ok");
  await rateLimitReset(dispatchMod.WRITE_BUCKET);
});

test("long arguments are stored cut down, never whole", async () => {
  const { write } = fakeTools();
  await dispatchMod.dispatch(write, { customerKey: "ana@example.com", body: "x".repeat(5000) });
  const { rows } = await pg.query<{ args: { body: string } }>(`select args from agent_activity`);
  assert.ok(rows[0].args.body.length < 400, `stored ${rows[0].args.body.length} characters of a 5,000-character argument`);
});

test("asking for the same thing twice is one proposal and one notification", async () => {
  const { risky } = fakeTools();
  const args = { customerKey: "ana@example.com", body: "Come back!", reason: "Lapsed." };
  const a = (await dispatchMod.dispatch(risky, args)).body as { proposalId: number };
  const b = (await dispatchMod.dispatch(risky, { ...args, reason: "Still lapsed." })).body as { proposalId: number; status: string };
  assert.equal(b.proposalId, a.proposalId, "the same request was queued twice");
  assert.equal(b.status, "pending_approval");
  assert.equal((await pg.query(`select 1 from agent_proposals`)).rows.length, 1);
  assert.equal((await pg.query(`select 1 from notifications`)).rows.length, 2, "two approvers, told once");
});

test("a burst of proposals does not become a burst of notifications", async () => {
  const { risky } = fakeTools();
  for (let i = 0; i < 6; i++) await dispatchMod.dispatch(risky, { customerKey: `c${i}@example.com`, body: "Hi" });
  assert.equal((await pg.query(`select 1 from agent_proposals`)).rows.length, 6);
  // Two approvers × one notification for the burst — not twelve pushes.
  assert.equal((await pg.query(`select 1 from notifications`)).rows.length, 2);
});

test("the queue has a ceiling, and so does an hour", async () => {
  const { risky } = fakeTools();
  const out: string[] = [];
  for (let i = 0; i < 4; i++) out.push((await dispatchMod.dispatch(risky, { customerKey: `p${i}@example.com`, body: "Hi" }, { maxPending: 3 })).outcome);
  assert.deepEqual(out, ["proposed", "proposed", "proposed", "refused"], "a fourth proposal was queued past a ceiling of three");
  await pg.query(`delete from agent_proposals`);
  const { rateLimitReset } = await import("@/lib/redis");
  await rateLimitReset(dispatchMod.PROPOSAL_BUCKET);
  const hour: string[] = [];
  for (let i = 0; i < 4; i++) hour.push((await dispatchMod.dispatch(risky, { customerKey: `h${i}@example.com`, body: "Hi" }, { proposalsPerHour: 2 })).outcome);
  assert.deepEqual(hour, ["proposed", "proposed", "refused", "refused"]);
});
