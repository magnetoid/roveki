import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  AutomationTrigger,
  AutomationStep,
  AutomationCanvas,
  AutomationGoal,
  AutomationExitRule,
  EnrollmentStatus,
  ActionKind,
  ActionStatus,
  ActionPayload,
} from "@/lib/automation/types";
import type { MessageChannel } from "@/lib/messaging";
import { ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Automation — in-app campaign engine                                */
/* ------------------------------------------------------------------ */

/** A campaign automation: one trigger + an ordered list of steps the engine
 * walks per enrolled customer. `autoSend=false` (default) drafts sends for
 * human approval; `true` fires automatically on the cron tick. */
export const automations = pgTable(
  "automations",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    name: text().notNull(),
    description: text(),
    enabled: boolean().notNull().default(false),
    autoSend: boolean().notNull().default(false), // approval-first by default
    trigger: jsonb().$type<AutomationTrigger>().notNull(),
    steps: jsonb().$type<AutomationStep[]>().notNull().default([]),
    /** Visual-builder graph (nodes + edges + positions). Editor source of
     * truth when present; always compiled into `steps` on save — the engine
     * only ever executes `steps`. */
    canvas: jsonb().$type<AutomationCanvas | null>(),
    /** Conversion goal — enrollments meeting it exit (goal_met) at wake time. */
    goal: jsonb().$type<AutomationGoal | null>(),
    /** Exit rule (suppression) — enrollments matching it exit (`exit_rule`) at
     * wake time, checked AFTER the goal (a conversion outranks a suppression). */
    exitRule: jsonb().$type<AutomationExitRule | null>(),
    /** Opt this automation out of the project-wide frequency cap (transactional
     * flows like order confirmations should always send). */
    capExempt: boolean().notNull().default(false),
    /**
     * Store-event triggers only consider events AFTER this moment. Stamped when
     * the automation is switched on.
     *
     * Every other trigger asks a question about the present ("who is overdue
     * now?"), so turning one on can only ever match today's state. A store event
     * is a STREAM, and store_events keeps thirteen months — so without this,
     * enabling "when an order is paid, thank them" would enrol every customer
     * who paid in the last year and send them all a thank-you for an order they
     * placed months ago. Nothing else in the engine prevents that: the
     * enrollment de-dup stops the SECOND send, not the first flood.
     */
    eventsFromAt: ts(),
    // cheap stat caches; source of truth is enrollments/actions
    enrolledCount: integer().notNull().default(0),
    completedCount: integer().notNull().default(0),
    pendingCount: integer().notNull().default(0),
    exitedCount: integer().notNull().default(0),
    lastRunAt: ts(),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [index("automations_enabled_idx").on(t.enabled)],
);

/** Per-customer cursor through an automation's steps — the heart of the engine.
 * `wakeAt` is when the next advance is due (null = ready now / blocked on
 * approval). The unique (automationId, customerKey) prevents double-enrollment. */
export const automationEnrollments = pgTable(
  "automation_enrollments",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    automationId: integer().notNull(),
    customerKey: text().notNull(),
    status: text().$type<EnrollmentStatus>().notNull().default("enrolled"),
    currentStepIndex: integer().notNull().default(0),
    wakeAt: ts(),
    blockedActionId: integer(), // set when paused on a pending_approval send
    enrolledAt: ts().defaultNow(),
    completedAt: ts(),
    /** Why an `exited` enrollment left early ("goal_met", "exit_rule", "failed"). */
    exitReason: text(),
    lastError: text(),
    /** Consecutive failed advance attempts. Reset on any successful advance.
     * Without it a deterministically-failing enrollment retried every 15 minutes
     * forever — never completing, never exiting, still counted as an active
     * enrollment, with the error written to `lastError` where nothing read it. */
    attempts: integer().notNull().default(0),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("auto_enroll_unique").on(t.automationId, t.customerKey),
    index("auto_enroll_due_idx").on(t.status, t.wakeAt),
    index("auto_enroll_customer_idx").on(t.customerKey),
  ],
);

/** Approval queue + execution log. The unique (enrollmentId, stepIndex) is the
 * idempotency keystone: a step materializes at most one action, so overlapping
 * cron ticks can never double-send. */
export const automationActions = pgTable(
  "automation_actions",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    automationId: integer().notNull(),
    enrollmentId: integer().notNull(),
    customerKey: text().notNull(),
    stepIndex: integer().notNull(),
    kind: text().$type<ActionKind>().notNull(), // send | tag | task
    channel: text().$type<MessageChannel>(), // send only
    payload: jsonb().$type<ActionPayload>().notNull(),
    status: text().$type<ActionStatus>().notNull().default("pending_approval"),
    scheduledFor: ts(),
    sentAt: ts(),
    messageId: integer(), // fk → messages.id (logged send)
    taskId: integer(), // fk → tasks.id (create_task)
    approvedBy: integer(),
    /** When the approval claim flipped this row to 'approved' — the stale-action
     * reaper judges from this, not created_at (a just-approved days-old draft
     * would otherwise be instantly "stale"). Null on engine auto-send rows,
     * whose created_at IS the claim time. */
    claimedAt: ts(),
    error: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("auto_action_dedupe").on(t.enrollmentId, t.stepIndex),
    index("auto_action_queue_idx").on(t.status, t.automationId),
    index("auto_action_enroll_idx").on(t.enrollmentId),
    // Serves the frequency-cap COUNT (per-customer sent messages in a window).
    index("auto_action_cap_idx").on(t.customerKey, t.sentAt),
  ],
);

/** GrapesJS project JSON for automation email steps, keyed by canvas node id.
 * A SIDE table (not inside steps jsonb): the doc is 10–100KB and the steps
 * array is duplicated into both `canvas` and `steps` and `select *`'d by every
 * cron tick — embedding would bloat every read. The compiled HTML the engine
 * actually sends stays in SendMessageStep.body; this row only makes the design
 * re-open editable. Requires the canvas node id to be stable (the Sequence tab
 * no longer nulls the canvas). */
export const automationStepDesigns = pgTable(
  "automation_step_designs",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    automationId: integer().notNull(),
    nodeId: text().notNull(),
    designDoc: jsonb(),
    updatedBy: integer(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("auto_step_design_unique").on(t.automationId, t.nodeId)],
);

export type Automation = typeof automations.$inferSelect;
export type AutomationEnrollment = typeof automationEnrollments.$inferSelect;
export type AutomationAction = typeof automationActions.$inferSelect;
