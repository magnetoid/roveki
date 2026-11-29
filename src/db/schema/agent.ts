import { pgTable, integer, text, index, serial, jsonb } from "drizzle-orm/pg-core";
import { ts } from "./_core";

/**
 * Janus — Roveki's inside brain (docs/superpowers/specs/2026-11-29-janus-inside-brain-design.md).
 *
 * Three append-mostly tables. None spreads projectScope(): the app is
 * single-tenant (AGENTS.md) and new tables do not carry the vestigial columns.
 *
 * Why these exist at all: Janus calls a tool the moment it decides to. It has
 * no approval step of its own and cannot say which person it acts for. So the
 * record of what it did, and the pause before anything risky, both live here.
 */

/** Every call Janus makes through its MCP door — reads included. This is the
 * answer to "what has it been doing?", which the audit log alone cannot give:
 * the audit log records changes, and most of what a brain does is look. */
export const agentActivity = pgTable(
  "agent_activity",
  {
    id: serial().primaryKey(),
    at: ts().notNull().defaultNow(),
    tool: text().notNull(),
    risk: text().notNull(), // read | write | risky
    /** ok | error | proposed | refused. `refused` is a rule saying no (read-only
     * mode, an unknown customer); `error` is something breaking. */
    outcome: text().notNull(),
    /** One plain sentence a person can read: "Added a note to ana@example.com". */
    summary: text().notNull(),
    /** The arguments as sent, truncated — enough to see what was asked, never a
     * place message bodies accumulate at full length. */
    args: jsonb().notNull().default({}),
    entity: text(),
    entityId: text(),
    /** The customer this concerned, so a GDPR erasure can find the row. */
    customerKey: text(),
    proposalId: integer(),
    durationMs: integer(),
    error: text(),
  },
  (t) => [index("agent_activity_at_idx").on(t.at), index("agent_activity_customer_idx").on(t.customerKey)],
);

/** A risky action Janus asked for and a person has yet to decide. The payload
 * is the tool's validated input; approving runs that same tool with it. */
export const agentProposals = pgTable(
  "agent_proposals",
  {
    id: serial().primaryKey(),
    createdAt: ts().notNull().defaultNow(),
    tool: text().notNull(),
    /** One plain sentence: "Send an email to ana@example.com". */
    title: text().notNull(),
    payload: jsonb().notNull(),
    /** Janus's own words for why. Shown as text to the approver; never trusted. */
    reason: text(),
    /** pending | executed | rejected | failed | expired. There is no separate
     * "approved": approving runs the action in the same step, so a row is never
     * left approved-but-not-done for something else to pick up. */
    status: text().notNull().default("pending"),
    decidedBy: integer(),
    decidedAt: ts(),
    decisionNote: text(),
    result: jsonb(),
    error: text(),
    entity: text(),
    entityId: text(),
    customerKey: text(),
    expiresAt: ts().notNull(),
  },
  (t) => [
    index("agent_proposals_status_idx").on(t.status, t.createdAt),
    index("agent_proposals_customer_idx").on(t.customerKey),
  ],
);

/** A piece of work Roveki asked Janus to do: a routine on its schedule, or a
 * person pressing "Run now". What Janus then did shows up in agent_activity. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: serial().primaryKey(),
    startedAt: ts().notNull().defaultNow(),
    routine: text().notNull(),
    /** schedule | manual */
    trigger: text().notNull(),
    triggeredBy: integer(),
    /** started | failed. Janus reports no completion back, so "started" means
     * Janus accepted the run; its effects are in the activity log. */
    status: text().notNull(),
    /** The id Janus gave the run, for looking it up on Janus's side. */
    janusRunId: text(),
    error: text(),
  },
  (t) => [index("agent_runs_routine_idx").on(t.routine, t.startedAt)],
);
