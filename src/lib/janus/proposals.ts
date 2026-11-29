/**
 * Proposals: the pause before anything risky.
 *
 * Janus asks; a person decides. A proposal is a risky tool call that was
 * validated and written down instead of run. Approving it runs that same tool
 * with that same input — re-validated, because time has passed and the row has
 * been sitting in a database — and records who said yes.
 *
 * Modelled on the automation send approvals (src/lib/automation/store.ts): the
 * decision claims the row with one UPDATE … WHERE status = 'pending' RETURNING,
 * so two people clicking Approve at once, or one person double-clicking, run
 * the action once.
 */
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getClient, getDb } from "@/db";
import { agentProposals } from "@/db/schema";
import { audit } from "@/lib/audit";
import { notifySafe } from "@/lib/messaging/notify";
import { rateLimit } from "@/lib/redis";
import { getJanusSettings } from "./settings";
import { ensureJanusUser } from "./identity";
import { recordActivity } from "./activity";
import { ToolRefusal, type AnyTool, type Subject } from "./tools/types";

export type ProposalStatus = "pending" | "running" | "executed" | "rejected" | "failed" | "expired";
export type ProposalRow = typeof agentProposals.$inferSelect;

/** A proposal nobody decides goes stale: the customer it was about has moved on. */
const EXPIRES_AFTER_DAYS = 14;
const NOTIFY_BUCKET = "janus:approval-notify";
const NOTIFY_WINDOW_SECONDS = 600;

/** The people who decide: active admins and managers. */
async function approverIds(): Promise<number[]> {
  const { rows } = await getClient().query<{ id: number }>(
    `select id from users where active = true and role in ('admin', 'manager') order by id`,
    [],
  );
  return rows.map((r) => r.id);
}

export async function createProposal(input: {
  tool: string;
  title: string;
  payload: unknown;
  reason?: string | null;
  subject?: Subject;
}): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .insert(agentProposals)
    .values({
      tool: input.tool,
      title: input.title.slice(0, 300),
      payload: input.payload as Record<string, unknown>,
      reason: input.reason?.trim().slice(0, 1000) || null,
      entity: input.subject?.entity ?? null,
      entityId: input.subject?.entityId ?? null,
      customerKey: input.subject?.customerKey ?? null,
      expiresAt: new Date(Date.now() + EXPIRES_AFTER_DAYS * 86_400_000),
    })
    .returning({ id: agentProposals.id });
  // One bell and one push per approver for a burst, not one per proposal: a
  // routine that proposes six messages should not buzz every manager's phone
  // six times. The queue itself shows how many are waiting.
  const firstInWindow = await rateLimit(NOTIFY_BUCKET, 1, NOTIFY_WINDOW_SECONDS);
  if (firstInWindow.ok) {
    await notifySafe(await approverIds(), {
      type: "janus_approval",
      title: "Janus needs your approval",
      body: input.title.slice(0, 200),
      href: "/janus",
      about: input.subject?.customerKey ?? undefined,
    });
  }
  return row.id;
}

/** A pending proposal for exactly this action, if one is already waiting. Janus
 * is told not to ask twice, but it is a language model: asking again must not
 * queue a second copy for a person to approve — and send — twice. */
export async function findPendingDuplicate(tool: string, payload: unknown): Promise<number | null> {
  const { rows } = await getClient().query<{ id: number }>(
    `select id from agent_proposals
      where status = 'pending' and expires_at > now() and tool = $1 and payload = $2::jsonb
      order by id limit 1`,
    [tool, JSON.stringify(payload)],
  );
  return rows[0]?.id ?? null;
}

/** Mark pending proposals past their date as expired. Cheap; called before the
 * queue is read so the queue never shows something that can no longer be run. */
export async function expireStaleProposals(now = new Date()): Promise<number> {
  const db = await getDb();
  const rows = await db
    .update(agentProposals)
    .set({ status: "expired" })
    .where(and(eq(agentProposals.status, "pending"), lt(agentProposals.expiresAt, now)))
    .returning({ id: agentProposals.id });
  return rows.length;
}

export async function listProposals(opts: { status?: ProposalStatus[]; limit?: number } = {}): Promise<ProposalRow[]> {
  await expireStaleProposals();
  const db = await getDb();
  const q = db.select().from(agentProposals);
  const filtered = opts.status?.length ? q.where(inArray(agentProposals.status, opts.status)) : q;
  return filtered.orderBy(desc(agentProposals.id)).limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
}

export async function countPendingProposals(): Promise<number> {
  const { rows } = await getClient().query<{ n: number }>(
    `select count(*)::int as n from agent_proposals where status = 'pending' and expires_at > now()`,
    [],
  );
  return rows[0]?.n ?? 0;
}

export type Decision =
  | { ok: true; status: "executed"; result: unknown }
  | { ok: true; status: "rejected" }
  | { ok: false; status: "failed"; error: string }
  /** Someone else got there first, or it expired — nothing was done by this call. */
  | { ok: false; status: "conflict"; error: string };

/** Reject: the action will never run. */
export async function rejectProposal(id: number, by: { userId: number; note?: string | null }): Promise<Decision> {
  const db = await getDb();
  const [row] = await db
    .update(agentProposals)
    .set({ status: "rejected", decidedBy: by.userId, decidedAt: new Date(), decisionNote: by.note?.trim().slice(0, 500) || null })
    .where(and(eq(agentProposals.id, id), eq(agentProposals.status, "pending")))
    .returning();
  if (!row) return { ok: false, status: "conflict", error: "This proposal has already been decided." };
  await audit({ userId: by.userId, action: "janus.proposal.reject", entity: "agent_proposal", entityId: id, detail: { tool: row.tool, title: row.title } });
  return { ok: true, status: "rejected" };
}

/**
 * Approve: run the action now, once.
 *
 * `findTool` is passed in rather than imported so the mechanism can be tested
 * with tools that exist only in a test, and so this module does not pull the
 * whole registry (and everything it imports) into every caller.
 */
export async function approveProposal(
  id: number,
  by: { userId: number; note?: string | null },
  findTool: (name: string) => AnyTool | undefined,
): Promise<Decision> {
  // The read-only brake covers the queue as well as the door. Without this, a
  // proposal from a run an admin has just stopped is still one click from
  // happening. It stays pending; declining is always allowed.
  if ((await getJanusSettings()).readOnly) {
    return { ok: false, status: "conflict", error: "Janus is in read-only mode. An admin switches that off in Super Admin → Janus before anything can be approved." };
  }
  const db = await getDb();
  // The claim. Only a pending, unexpired row can be taken, and only once.
  const [row] = await db
    .update(agentProposals)
    .set({ status: "running", decidedBy: by.userId, decidedAt: new Date(), decisionNote: by.note?.trim().slice(0, 500) || null })
    .where(and(eq(agentProposals.id, id), eq(agentProposals.status, "pending"), gt(agentProposals.expiresAt, sql`now()`)))
    .returning();
  if (!row) return { ok: false, status: "conflict", error: "This proposal has already been decided, or has expired." };

  const finish = async (status: "executed" | "failed", fields: { result?: unknown; error?: string }) => {
    await db
      .update(agentProposals)
      .set({ status, result: (fields.result ?? null) as Record<string, unknown> | null, error: fields.error?.slice(0, 1000) ?? null })
      .where(eq(agentProposals.id, id));
  };
  const subject: Subject = { entity: row.entity ?? undefined, entityId: row.entityId ?? undefined, customerKey: row.customerKey ?? undefined };
  // `error` is the truth, for the activity log. `shown` is what is safe to put
  // in front of the approver AND to store on the row — Janus reads the row back
  // through list_my_proposals, so an internal error message must not live there.
  const fail = async (error: string, shown = error): Promise<Decision> => {
    await finish("failed", { error: shown });
    await recordActivity({ tool: row.tool, risk: "risky", outcome: "error", summary: `Approved but not done: ${row.title}`, args: row.payload, subject, proposalId: id, error });
    await audit({ userId: by.userId, action: "janus.proposal.approve", entity: "agent_proposal", entityId: id, detail: { tool: row.tool, title: row.title, outcome: "failed" } });
    return { ok: false, status: "failed", error: shown };
  };

  const tool = findTool(row.tool);
  if (!tool || tool.risk !== "risky") return fail(`The "${row.tool}" action no longer exists.`);
  // Re-validate: the payload has been at rest, and the tool's rules may have
  // changed since Janus asked.
  const parsed = z.object(tool.input).strict().safeParse(row.payload);
  if (!parsed.success) return fail("What Janus asked for is no longer a valid request for this action.");

  const started = Date.now();
  let result: unknown;
  try {
    result = await tool.run(parsed.data, { actorId: await ensureJanusUser(), approvedBy: by.userId });
  } catch (err) {
    if (err instanceof ToolRefusal) return fail(err.message);
    console.error(`[janus] approved proposal ${id} failed:`, err);
    return fail(err instanceof Error ? err.message : String(err), "The action could not be completed. It has been logged for an admin to look at.");
  }
  // The action HAS happened. If writing that down fails, it must not be reported
  // as "could not be completed" — that invites a second approval and a second
  // send. The row stays "running", which the queue shows as started.
  try {
    await finish("executed", { result });
    await recordActivity({ tool: row.tool, risk: "risky", outcome: "ok", summary: `Approved and done: ${row.title}`, args: row.payload, subject, proposalId: id, durationMs: Date.now() - started });
    await audit({ userId: by.userId, action: "janus.proposal.approve", entity: "agent_proposal", entityId: id, detail: { tool: row.tool, title: row.title, outcome: "executed" } });
  } catch (err) {
    console.error(`[janus] proposal ${id} ran but could not be recorded as done:`, err);
  }
  return { ok: true, status: "executed", result };
}
