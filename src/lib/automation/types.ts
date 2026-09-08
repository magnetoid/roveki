/**
 * Automation domain types (client-safe — no DB import).
 *
 * An automation is a single TRIGGER plus an ORDERED list of STEPS the engine
 * walks per enrolled customer (see lib/automation/engine.ts). Stored as JSON on
 * the `automations` table via Drizzle `$type<>()`, mirroring how segments store
 * their `SegmentCriteria`.
 */
import type { SegmentCriteria } from "@/lib/segments/types";
import type { MessageChannel } from "@/lib/messaging";

/* ------------------------------------------------------------------ */
/* Triggers — how customers get enrolled                              */
/* ------------------------------------------------------------------ */

export type AutomationEvent = "reorder_due" | "lifecycle_change" | "tag_added" | "store_event";

/**
 * Store events that may start an automation.
 *
 * A deliberate subset of what the plugin sends. `order.updated` is excluded
 * because a shop edit is not a customer action — it fires when staff touch an
 * order, and triggering a customer message on it would be surprising. Likewise
 * `order.deleted` and `customer.updated`: real, worth recording on the timeline,
 * but not something to message someone about.
 */
export const AUTOMATION_STORE_EVENTS = [
  "order.created",
  "order.paid",
  "order.completed",
  "order.cancelled",
  "order.refunded",
  "order.failed",
  "customer.created",
] as const;

export type AutomationStoreEvent = (typeof AUTOMATION_STORE_EVENTS)[number];

export type AutomationTrigger =
  | {
      type: "segment";
      /** Either an existing segment's id (criteria read from it) … */
      segmentId?: number;
      /** … or an inline criteria snapshot (preferred — independent of materialize). */
      criteria?: SegmentCriteria;
      /** Allow re-enrolling a customer who already completed. */
      reEnter?: boolean;
    }
  | {
      type: "event";
      event: AutomationEvent;
      /** lifecycle_change → target stage (e.g. "At-Risk"). */
      toStage?: string;
      /** tag_added → the tag that enrolls. */
      tag?: string;
      /** store_event → which one, e.g. "order.paid". */
      storeEvent?: AutomationStoreEvent;
      reEnter?: boolean;
    }
  | {
      type: "date";
      /** The only customer date on file: their first order (≥ a year old). */
      date: "first_order_anniversary";
      /** Enroll this many days BEFORE the anniversary (0 = on the day). */
      daysBefore?: number;
      reEnter?: boolean;
    }
  | { type: "manual" };

export type TriggerType = AutomationTrigger["type"];

/* ------------------------------------------------------------------ */
/* Steps — the ordered sequence                                       */
/* ------------------------------------------------------------------ */

export type StepKind = "send_message" | "wait" | "condition" | "add_tag" | "create_task" | "split";

/** Explicit jump target compiled from the canvas graph. Steps written by the
 * linear list builder omit it (fall through to index + 1); `END_JUMP` (-1)
 * completes the enrollment. This is what lets the canvas express real
 * branches while the engine keeps its battle-tested linear cursor. */
export const END_JUMP = -1;

interface StepBase {
  /** Next step index after this one (compiled from the canvas). */
  next?: number;
}

export interface SendMessageStep extends StepBase {
  kind: "send_message";
  channel: MessageChannel;
  /** Advisory — the body is always snapshotted so a deleted template can't break a run. */
  templateKey?: string;
  subject?: string;
  /** May be HTML (TipTap). Snapshotted at save time. */
  body: string;
  /** body was compiled by the email designer — edit there, not in the inline
   * rich-text editor (Lexical would mangle compiled MJML output). */
  designed?: boolean;
}

export interface WaitStep extends StepBase {
  kind: "wait";
  unit: "hours" | "days";
  amount: number;
  /** After the delay, land at this wall-clock time (project timezone), e.g. "10:00". */
  untilTime?: string;
  /** After the delay, land on this weekday (0–6, 0 = Sunday). */
  untilDow?: number;
}

export interface ConditionStep extends StepBase {
  kind: "condition";
  criteria: SegmentCriteria;
  /** Legacy linear-builder behaviour when false (used when falseNext is absent). */
  onFalse: "skip_to_end" | "skip_next";
  /** Canvas-compiled branch targets (`next` is unused on conditions). */
  trueNext?: number;
  falseNext?: number;
}

export interface AddTagStep extends StepBase {
  kind: "add_tag";
  tag: string;
}

export interface CreateTaskStep extends StepBase {
  kind: "create_task";
  title: string;
  taskType?: string;
  priority?: "low" | "normal" | "high";
  dueInDays?: number;
  body?: string;
}

/** Random A/B split. Deterministic per enrollment (fnv1a of automation/
 * enrollment/step) so an idempotent re-run always takes the same branch.
 * Branch A rides the canvas "true" handle / trueNext, B the "false" handle /
 * falseNext — same plumbing as conditions, no new edge vocabulary. */
export interface SplitStep extends StepBase {
  kind: "split";
  /** % of enrollments taking branch A (1–99); the rest take B. */
  percentA: number;
  trueNext?: number;
  falseNext?: number;
}

export type AutomationStep = SendMessageStep | WaitStep | ConditionStep | AddTagStep | CreateTaskStep | SplitStep;

/* ------------------------------------------------------------------ */
/* Goals                                                               */
/* ------------------------------------------------------------------ */

/** An automation's conversion goal. Checked when an enrollment wakes, BEFORE
 * any step executes — a customer who meets it exits immediately (status
 * `exited`, exitReason `goal_met`) and counts as a conversion. */
export interface AutomationGoal {
  criteria: SegmentCriteria;
}

/** An automation's exit rule — the goal's suppression twin. Checked when an
 * enrollment wakes, AFTER the goal (converting outranks suppression): a
 * customer who matches exits (status `exited`, exitReason `exit_rule`)
 * without counting as a conversion. */
export interface AutomationExitRule {
  criteria: SegmentCriteria;
}

/* ------------------------------------------------------------------ */
/* Canvas — the visual builder's graph (editor source of truth)        */
/* ------------------------------------------------------------------ */

/** A node on the canvas. `trigger` is the single entry point (its config
 * lives on automation.trigger); every other node wraps one step's config. */
export interface CanvasNode {
  id: string; // client-generated, stable
  kind: StepKind | "trigger";
  /** Step config for step nodes (never for the trigger node). */
  step?: AutomationStep;
  x: number;
  y: number;
}

/** Directed edge. Condition nodes have two outgoing handles: "true"/"false";
 * every other node has at most one outgoing edge (handle omitted). */
export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  handle?: "true" | "false";
}

/** The stored canvas. Compiled to `steps` (with jump indices) on save —
 * execution always runs the compiled array, never the graph itself. */
export interface AutomationCanvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/* ------------------------------------------------------------------ */
/* Engine status enums                                                */
/* ------------------------------------------------------------------ */

export type EnrollmentStatus = "enrolled" | "waiting" | "completed" | "exited";
export type ActionKind = "send" | "tag" | "task" | "split";
export type ActionStatus = "pending_approval" | "approved" | "sent" | "failed" | "skipped";

/** Payload snapshot carried on an automation_action row. */
export interface ActionPayload {
  subject?: string;
  body?: string;
  to?: string;
  tag?: string;
  title?: string;
  taskType?: string;
  priority?: string;
  /** Reason a send was skipped (do_not_contact | unsubscribed | no_recipient). */
  reason?: string;
  /** Which side a split step rolled ("a" | "b") — powers per-branch stats. */
  branch?: "a" | "b";
}

/** Human-readable one-line summary of a trigger, for list views. */
export function triggerSummary(t: AutomationTrigger): string {
  switch (t.type) {
    case "segment":
      return t.segmentId ? `Segment #${t.segmentId}` : "Matching customers";
    case "event":
      if (t.event === "lifecycle_change") return `Becomes ${t.toStage ?? "a stage"}`;
      if (t.event === "tag_added") return `Tagged “${t.tag ?? "…"}”`;
      return "Reorder due";
    case "date":
      return t.daysBefore
        ? `First-order anniversary, ${t.daysBefore} day${t.daysBefore === 1 ? "" : "s"} early`
        : "First-order anniversary";
    case "manual":
      return "Manual enrollment";
  }
}

export const STEP_LABELS: Record<StepKind, string> = {
  send_message: "Send message",
  wait: "Wait",
  condition: "Condition",
  add_tag: "Add tag",
  create_task: "Create task",
  split: "A/B split",
};
