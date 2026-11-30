/**
 * The one path every Janus tool call takes.
 *
 * Janus calls a tool the instant it decides to: it has no approval step of its
 * own. So the rule "risky things wait for a person" cannot be something each
 * tool remembers to do. It is enforced here, from the tool's declared risk:
 *
 *   read   → run, record
 *   write  → refused in read-only mode; otherwise run as Janus, record
 *   risky  → NEVER run here. Validate, write a proposal, tell the approvers,
 *            and answer "pending approval".
 *
 * Every outcome comes back as an ordinary result. That matters: Janus stops
 * calling Roveki for a minute after three errors in a row, so "you may not do
 * that" and "that is waiting for a person" must not look like faults.
 */
import { z } from "zod";
import { rateLimit } from "@/lib/redis";
import { ensureJanusUser } from "./identity";
import { recordActivity, type Outcome } from "./activity";
import { countPendingProposals, createProposal, findPendingDuplicate } from "./proposals";
import { getJanusSettings } from "./settings";
import { ToolRefusal, type AnyTool, type Subject } from "./tools/types";

export interface DispatchResult {
  outcome: Outcome;
  /** What Janus is told. Always an object that says plainly what happened. */
  body: unknown;
}

/** Janus's note to the approver, accepted on every risky tool. It is not part of
 * the action: it is stripped before the tool's own input is validated. */
export const REASON_FIELD = "reason";

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
    .join("; ");
}

/** Ordinary writes Janus may make in an hour. Tagging one customer is an
 * ordinary write and tagging five hundred needs a person — so five hundred
 * single tags in a row must not be a way round that. Past this, Janus is told
 * to use the bulk tool, which is approved. */
export const WRITES_PER_HOUR = 120;
export const WRITE_BUCKET = "janus:writes";

/** Proposals are work for a person. Two ceilings keep Janus from burying the
 * people who approve: how many may be waiting at once, and how many it may
 * raise in an hour. */
export const MAX_PENDING_PROPOSALS = 50;
export const PROPOSALS_PER_HOUR = 30;
export const PROPOSAL_BUCKET = "janus:proposals";

export interface DispatchOptions {
  writesPerHour?: number;
  proposalsPerHour?: number;
  maxPending?: number;
}

export async function dispatch(tool: AnyTool, rawArgs: unknown, opts: DispatchOptions = {}): Promise<DispatchResult> {
  const started = Date.now();
  const raw = rawArgs && typeof rawArgs === "object" ? { ...(rawArgs as Record<string, unknown>) } : {};
  let reason: string | null = null;
  if (tool.risk === "risky") {
    if (typeof raw[REASON_FIELD] === "string") reason = raw[REASON_FIELD] as string;
    delete raw[REASON_FIELD];
  }

  const done = async (
    outcome: Outcome,
    body: unknown,
    extra: { summary?: string; args?: unknown; subject?: Subject; proposalId?: number; error?: string } = {},
  ): Promise<DispatchResult> => {
    await recordActivity({
      tool: tool.name,
      risk: tool.risk,
      outcome,
      summary: extra.summary ?? tool.title,
      args: extra.args ?? raw,
      subject: extra.subject,
      proposalId: extra.proposalId,
      durationMs: Date.now() - started,
      error: extra.error,
    });
    return { outcome, body };
  };

  const parsed = z.object(tool.input).strict().safeParse(raw);
  if (!parsed.success) {
    const why = describeIssues(parsed.error);
    return done("refused", { ok: false, refused: true, reason: `The arguments do not fit this tool — ${why}` }, { error: why });
  }
  const args = parsed.data;
  const summary = tool.summarize(args);
  const subject = tool.subject?.(args);

  if (tool.risk !== "read" && (await getJanusSettings()).readOnly) {
    return done(
      "refused",
      { ok: false, refused: true, reason: "Janus is in read-only mode. An admin has paused changes; reading still works." },
      { summary, args, subject },
    );
  }

  if (tool.risk === "risky") {
    const waiting = await findPendingDuplicate(tool.name, args);
    if (waiting != null) {
      return done(
        "proposed",
        {
          status: "pending_approval",
          proposalId: waiting,
          title: summary,
          note: "You already asked for exactly this and it is still waiting for a person. Nothing new was queued. Do not ask again.",
        },
        { summary, args, subject, proposalId: waiting },
      );
    }
    const maxPending = opts.maxPending ?? MAX_PENDING_PROPOSALS;
    if ((await countPendingProposals()) >= maxPending) {
      return done(
        "refused",
        { ok: false, refused: true, reason: `${maxPending} proposals are already waiting for a person. Do not propose anything more until some have been decided.` },
        { summary, args, subject },
      );
    }
    const hourly = await rateLimit(PROPOSAL_BUCKET, opts.proposalsPerHour ?? PROPOSALS_PER_HOUR, 3600);
    if (!hourly.ok) {
      return done(
        "refused",
        { ok: false, refused: true, reason: "You have proposed as much as a person can reasonably review in an hour. Stop proposing for now." },
        { summary, args, subject },
      );
    }
    const proposalId = await createProposal({ tool: tool.name, title: summary, payload: args, reason, subject });
    return done(
      "proposed",
      {
        status: "pending_approval",
        proposalId,
        title: summary,
        note: "This needs a person's approval in Roveki before it happens. It has NOT been done. Do not call this tool again for the same thing — use list_my_proposals later to see what was decided.",
      },
      { summary, args, subject, proposalId },
    );
  }

  if (tool.risk === "write") {
    const limit = await rateLimit(WRITE_BUCKET, opts.writesPerHour ?? WRITES_PER_HOUR, 3600);
    if (!limit.ok) {
      return done(
        "refused",
        {
          ok: false,
          refused: true,
          reason: "You have made as many individual changes as are allowed in an hour. If many records need the same change, propose it once with a bulk tool so a person can approve it.",
        },
        { summary, args, subject },
      );
    }
  }

  try {
    const result = await tool.run(args, { actorId: await ensureJanusUser() });
    return done("ok", result, { summary, args, subject });
  } catch (err) {
    if (err instanceof ToolRefusal) {
      return done("refused", { ok: false, refused: true, reason: err.message }, { summary, args, subject, error: err.message });
    }
    // The real error is kept for people (activity log, server log). Janus gets a
    // sentence: internals are not something to hand to a language model that
    // also reads customer email.
    console.error(`[janus] tool ${tool.name} failed:`, err);
    return done(
      "error",
      { ok: false, error: "Roveki could not complete this. It has been logged for a person to look at; trying again will not help." },
      { summary, args, subject, error: err instanceof Error ? err.message : String(err) },
    );
  }
}
