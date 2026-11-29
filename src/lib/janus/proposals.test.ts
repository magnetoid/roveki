import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A PERSON'S YES RUNS THE ACTION ONCE. EVERYTHING ELSE RUNS IT NEVER.
 *
 * The approvals queue is the only thing standing between Janus and a message
 * leaving the building, so each way it could run something it should not is a
 * test: two approvals at once, an approval after a rejection, an approval after
 * the proposal went stale, a payload that was altered while it waited, and a
 * tool that has since stopped being a risky tool.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let proposals: typeof import("./proposals");
let dispatchMod: typeof import("./dispatch");
let types: typeof import("./tools/types");
let identity: typeof import("./identity");
let settings: typeof import("@/lib/settings");

const runs: { args: unknown; ctx: { actorId: number; approvedBy?: number } }[] = [];
let send: import("./tools/types").AnyTool;
const find = (name: string) => (name === "fake_send" ? send : undefined);

before(async () => {
  ({ pg } = await installTestDb());
  proposals = await import("./proposals");
  dispatchMod = await import("./dispatch");
  types = await import("./tools/types");
  identity = await import("./identity");
  settings = await import("@/lib/settings");
  send = types.defineTool({
    name: "fake_send",
    title: "Fake send",
    description: "Sends a thing.",
    risk: "risky",
    input: { customerKey: z.string(), body: z.string().min(1) },
    example: { customerKey: "ana@example.com", body: "hello" },
    summarize: (a) => `Send a message to ${a.customerKey}`,
    subject: (a) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey }),
    run: async (a, ctx) => {
      runs.push({ args: a, ctx });
      if (a.body === "unsubscribed") throw new types.ToolRefusal("This customer has unsubscribed.");
      if (a.body === "boom") throw new Error("smtp exploded: password=hunter2");
      await new Promise((r) => setTimeout(r, 30)); // long enough for a second click to arrive
      return { sent: true };
    },
  });
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  identity.__resetJanusUserCache();
  runs.length = 0;
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active)
     VALUES (12, 'mgr@x.com', 'mgr@x.com', 'x', 'Max Manager', 'manager', true)`,
  );
});

async function propose(body = "Come back!"): Promise<number> {
  const r = await dispatchMod.dispatch(send, { customerKey: "ana@example.com", body, reason: "Lapsed." });
  return (r.body as { proposalId: number }).proposalId;
}
const row = async (id: number) =>
  (await pg.query<{ status: string; decided_by: number | null; result: unknown; error: string | null }>(
    `select status, decided_by, result, error from agent_proposals where id = $1`,
    [id],
  )).rows[0];

test("approving runs the action once, as Janus, with the approver on record", async () => {
  const id = await propose();
  assert.equal(runs.length, 0);
  const d = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.deepEqual(d, { ok: true, status: "executed", result: { sent: true } });
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].args, { customerKey: "ana@example.com", body: "Come back!" });
  assert.deepEqual(runs[0].ctx, { actorId: await identity.ensureJanusUser(), approvedBy: 12 });
  assert.deepEqual(await row(id), { status: "executed", decided_by: 12, result: { sent: true }, error: null });
  const audit = (await pg.query<{ user_id: number; action: string }>(`select user_id, action from audit_log order by id`)).rows;
  assert.deepEqual(audit, [{ user_id: 12, action: "janus.proposal.approve" }]);
  const act = (await pg.query<{ outcome: string; proposal_id: number }>(`select outcome, proposal_id from agent_activity order by id`)).rows;
  assert.deepEqual(act, [{ outcome: "proposed", proposal_id: id }, { outcome: "ok", proposal_id: id }]);
});

test("two approvals at the same moment run it once", async () => {
  const id = await propose();
  const [a, b] = await Promise.all([
    proposals.approveProposal(id, { userId: 12 }, find),
    proposals.approveProposal(id, { userId: 12 }, find),
  ]);
  assert.equal(runs.length, 1, "a double-click sent the message twice");
  assert.deepEqual([a.status, b.status].sort(), ["conflict", "executed"]);
});

test("a rejected proposal never runs, even if approved afterwards", async () => {
  const id = await propose();
  assert.deepEqual(await proposals.rejectProposal(id, { userId: 12, note: "Not now." }), { ok: true, status: "rejected" });
  const later = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.equal(later.status, "conflict");
  assert.equal(runs.length, 0);
  assert.equal((await row(id)).status, "rejected");
  assert.equal((await proposals.rejectProposal(id, { userId: 12 })).status, "conflict", "rejected twice");
});

test("a proposal that went stale cannot be approved", async () => {
  const id = await propose();
  await pg.query(`update agent_proposals set expires_at = now() - interval '1 minute' where id = $1`, [id]);
  const d = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.equal(d.status, "conflict");
  assert.equal(runs.length, 0);
  const listed = await proposals.listProposals();
  assert.equal(listed[0].status, "expired", "the queue still showed a stale proposal as waiting");
  assert.equal(await proposals.countPendingProposals(), 0);
});

test("a payload altered while it waited is not run", async () => {
  const id = await propose();
  await pg.query(`update agent_proposals set payload = '{"customerKey":"ana@example.com","body":"hi","extra":"smuggled"}'::jsonb where id = $1`, [id]);
  const d = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.equal(d.status, "failed");
  assert.equal(runs.length, 0, "an unvalidated payload reached the tool");
  assert.equal((await row(id)).status, "failed");
});

test("an action that is refused or breaks at approval is marked failed, and says why only when it is safe to", async () => {
  const refused = await proposals.approveProposal(await propose("unsubscribed"), { userId: 12 }, find);
  assert.deepEqual(refused, { ok: false, status: "failed", error: "This customer has unsubscribed." });
  const id = await propose("boom");
  const broke = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.equal(broke.status, "failed");
  assert.ok(!JSON.stringify(broke).includes("hunter2"), "an internal error was shown to the approver");
  // The proposal row is what the approvals screen prints and what Janus reads
  // back through list_my_proposals — so it carries the safe sentence only. The
  // real error is kept where people investigate: the activity log.
  assert.ok(!JSON.stringify(await row(id)).includes("hunter2"), "an internal error was stored on the proposal, where Janus and the queue can read it");
  const logged = (await pg.query<{ error: string }>(`select error from agent_activity where proposal_id = $1 and outcome = 'error'`, [id])).rows[0];
  assert.match(logged.error, /smtp exploded/, "the real error must be kept for the activity log");
});

test("a proposal for a tool that is gone, or no longer risky, is not run", async () => {
  const id = await propose();
  const gone = await proposals.approveProposal(id, { userId: 12 }, () => undefined);
  assert.equal(gone.status, "failed");
  const id2 = await propose();
  const tame = { ...send, risk: "write" as const };
  const d = await proposals.approveProposal(id2, { userId: 12 }, () => tame);
  assert.equal(d.status, "failed");
  assert.equal(runs.length, 0);
});

test("read-only stops approvals too: a paused Janus has nothing one click from running", async () => {
  const janusSettings = await import("./settings");
  const id = await propose();
  await janusSettings.setJanusReadOnly(true);
  const d = await proposals.approveProposal(id, { userId: 12 }, find);
  assert.equal(d.ok, false);
  assert.equal(runs.length, 0, "an action ran while Janus was paused");
  assert.equal((await row(id)).status, "pending", "the proposal must stay pending, to be decided once the brake is off");
  // Declining is always allowed.
  assert.equal((await proposals.rejectProposal(id, { userId: 12 })).status, "rejected");
});
