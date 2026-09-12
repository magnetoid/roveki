/**
 * The automation builder's narrated copy — every sentence and counter the
 * canvas reads aloud, computed from queried values.
 *
 * Pure by design (ADR 0016): the builder is a "use client" React Flow tree, and
 * wording assembled inline inside it would be untestable and would drift the
 * moment a second node kind wanted the same phrase. Nothing here does I/O, calls
 * an AI, reads a clock or formats money — money arrives pre-formatted from the
 * server, which is the only place that knows the project's currency and its
 * "show pennies" setting.
 *
 * The rule the wording encodes, twice over:
 *   - A zero is omitted, never printed. "0% opened" on a send that predates
 *     open tracking reads as a failure when it is really an absence of data.
 *   - A number the engine does not record is ABSENT, not estimated. Conditions
 *     write no action row, so a condition has no per-branch counts and says so.
 */
import type { AutomationTrigger, StepKind } from "@/lib/automation/types";
import type { Tone } from "@/components/briefing/tone";
import { appLocale } from "@/lib/format";

/* ------------------------------------------------------------------ */
/* Shared shapes                                                       */
/* ------------------------------------------------------------------ */

/** Per-node counters, as `getStepStats` returns them for one step. */
export interface NodeCounts {
  /** Action rows this step has ever produced, whatever their outcome. */
  drafted: number;
  sent: number;
  failed: number;
  skipped: number;
  pendingApproval: number;
  /** Drafts a person clicked Approve on (claimed_at is stamped at that click). */
  approved: number;
  /** Drafts a person skipped from the queue by hand. Engine suppressions carry
   * a payload reason and are deliberately excluded — this is a human verdict,
   * and the button that produces it is labelled "Skip", as the audit action is. */
  rejected: number;
  /** Median seconds between a draft appearing and a person claiming it. */
  medianApprovalSeconds: number | null;
  waitingHere: number;
  branchA: number;
  branchB: number;
  opened: number;
  clicked: number;
}

export const EMPTY_COUNTS: NodeCounts = {
  drafted: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
  pendingApproval: 0,
  approved: 0,
  rejected: 0,
  medianApprovalSeconds: null,
  waitingHere: 0,
  branchA: 0,
  branchB: 0,
  opened: 0,
  clicked: 0,
};

const n = (v: number) => v.toLocaleString(appLocale());

/* ------------------------------------------------------------------ */
/* Top bar — the flow's lifetime numbers                               */
/* ------------------------------------------------------------------ */

export interface FlowStat {
  key: string;
  value: string;
  label: string;
  /** ADR 0011: every figure says where it came from. */
  title: string;
}

export interface FlowStatsInput {
  enrolled: number;
  completed: number;
  /** Pre-formatted in the store's currency, or null when nothing is attributed. */
  attributedRevenue: string | null;
}

/**
 * The inline run beside the flow's name. When nothing has ever enrolled there
 * is no run at all — three zeros would claim the flow had been measured and
 * found empty, when in fact it has never been tried.
 */
export function flowStats(i: FlowStatsInput): { items: FlowStat[]; note: string | null } {
  if (i.enrolled <= 0) return { items: [], note: "Not yet run" };
  const items: FlowStat[] = [
    {
      key: "enrolled",
      value: n(i.enrolled),
      label: "enrolled",
      title: "Contacts this flow has ever taken in, including those that have since finished.",
    },
    {
      key: "completed",
      value: n(i.completed),
      label: "completed",
      title: "Enrollments that reached the end of the flow.",
    },
  ];
  if (i.attributedRevenue) {
    items.push({
      key: "attributed",
      value: i.attributedRevenue,
      label: "attributed",
      title: "Paid revenue from orders placed after a click on a message this flow sent (last-touch).",
    });
  }
  return { items, note: null };
}

/** "Active" / "Paused" — the flow's own state, not its validity. */
export function flowStatus(enabled: boolean): { label: string; tone: Tone; title: string } {
  return enabled
    ? { label: "Active", tone: "ok", title: "Enrolling contacts and running steps on every cron tick." }
    : { label: "Paused", tone: "neutral", title: "No new enrollments and no steps run while this is off." };
}

/* ------------------------------------------------------------------ */
/* The lock banner                                                     */
/* ------------------------------------------------------------------ */

/**
 * Why editing is partly locked. Deliberately NOT "pause the flow to edit": the
 * server permits APPENDING steps to a live flow and refuses only reorders and
 * removals (updateAutomation's append-only check), so a flat "you cannot edit"
 * would be stricter than the engine and would remove working capability.
 */
export function lockNotice(active: number | null): { lead: string; rest: string } | null {
  if (active === 0) return null;
  if (active != null && active < 0) return null;
  return {
    lead: active == null ? "Contacts are mid-flow." : `${n(active)} contact${active === 1 ? " is" : "s are"} mid-flow.`,
    rest:
      "You can add steps at the end; reordering or removing an existing step waits until they finish — or pause the flow. Waiting contacts hold their place.",
  };
}

/* ------------------------------------------------------------------ */
/* The trigger node                                                    */
/* ------------------------------------------------------------------ */

/** The word on the trigger node's dark band. */
export function triggerKindLabel(t: AutomationTrigger): string {
  switch (t.type) {
    case "segment":
      return "segment entry";
    case "event":
      return "event";
    case "date":
      return "date";
    case "manual":
      return "manual";
  }
}

/**
 * The trigger as a sentence. `segmentName` is resolved by the caller against the
 * segment list the page already loads — `triggerSummary()` can only print
 * "Segment #12", which names a row id at a reader.
 */
export function triggerHeadline(t: AutomationTrigger, segmentName?: string | null): string {
  switch (t.type) {
    case "segment":
      if (t.segmentId) return segmentName ? `Enters “${segmentName}”` : "Enters a segment that no longer exists";
      return t.criteria ? "Matches the trigger's own rules" : "No segment chosen yet";
    case "event":
      if (t.event === "lifecycle_change") return `Becomes ${t.toStage ?? "a lifecycle stage"}`;
      if (t.event === "tag_added") return `Tagged “${t.tag ?? "…"}”`;
      if (t.event === "store_event") return t.storeEvent ? `Store event “${t.storeEvent}”` : "A store event";
      return "Reorder falls due";
    case "date":
      return t.daysBefore
        ? `${n(t.daysBefore)} day${t.daysBefore === 1 ? "" : "s"} before the first-order anniversary`
        : "On the first-order anniversary";
    case "manual":
      return "Added by hand";
  }
}

/** How often the trigger is asked — fixed per kind, not a measurement. */
export function triggerCadence(t: AutomationTrigger): string {
  switch (t.type) {
    case "segment":
      return "re-evaluated each run";
    case "event":
      return "on the event";
    case "date":
      return "checked daily";
    case "manual":
      return "manual only";
  }
}

/** "re-evaluated each run · 96 enrolled all-time" — the count is dropped when
 * it is zero, so a flow that has never run says only how it would fire. */
export function triggerSubline(t: AutomationTrigger, enrolled: number): string {
  const cadence = triggerCadence(t);
  if (enrolled <= 0) return `${cadence} · nobody enrolled yet`;
  return `${cadence} · ${n(enrolled)} enrolled all-time`;
}

/* ------------------------------------------------------------------ */
/* Node counters                                                       */
/* ------------------------------------------------------------------ */

export interface NodeCounter {
  key: string;
  /** Pre-formatted — "89", "58%", "4h". */
  value: string;
  label: string;
  tone: Tone;
  title: string;
}

/** "4h" / "35m" / "2d" — an approval wait, at the width a node card has. */
export function formatWait(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 90) return `${Math.round(seconds)}s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** Whole-percent rate, or null when the denominator is zero. */
export function ratePct(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 100);
}

/** What a step's completed actions are CALLED. A create_task step writes the
 * same 'sent' status a send does; printing "46 sent" for tasks is the number
 * being right and the word being wrong. */
const DONE_LABEL: Partial<Record<StepKind, string>> = {
  send_message: "sent",
  add_tag: "tags applied",
  create_task: "tasks created",
};

export const OPEN_RATE_CAVEAT =
  "Opens count unique contacts, and Apple Mail pre-fetches images — clicks are the honest number.";

/**
 * The counter row under a node. Ordering is deliberate: what needs a person
 * comes first, then what a person decided, then what the machine did, then what
 * went wrong, and finally who is standing here right now.
 */
export function nodeCounters({
  kind,
  counts,
  approvalFirst,
}: {
  kind: StepKind;
  counts: NodeCounts;
  /** The flow drafts for approval (automations.autoSend === false). */
  approvalFirst: boolean;
}): NodeCounter[] {
  const out: NodeCounter[] = [];
  const isSend = kind === "send_message";

  if (counts.pendingApproval > 0) {
    out.push({
      key: "waiting",
      value: n(counts.pendingApproval),
      label: "waiting",
      tone: "warn",
      title: "Drafted and waiting for a person before it can send.",
    });
  }
  if (isSend && approvalFirst && counts.drafted > 0) {
    out.push({
      key: "drafted",
      value: n(counts.drafted),
      label: "drafted",
      tone: "neutral",
      title: "Messages this step has written, whatever became of them.",
    });
  }
  if (approvalFirst && counts.approved > 0) {
    out.push({
      key: "approved",
      value: n(counts.approved),
      label: "approved",
      tone: "ok",
      title: "Drafts a person approved. Automatic sends are not counted here.",
    });
  }
  if (approvalFirst && counts.rejected > 0) {
    out.push({
      key: "rejected",
      value: n(counts.rejected),
      label: "skipped by hand",
      tone: "neutral",
      title: "Drafts a person skipped from the approval queue — the Skip button, not a decision the engine made.",
    });
  }
  const wait = approvalFirst ? formatWait(counts.medianApprovalSeconds) : null;
  if (wait) {
    out.push({
      key: "wait",
      value: wait,
      label: "median wait",
      tone: "neutral",
      title: "Middle time between a draft appearing and a person deciding on it.",
    });
  }

  const doneLabel = DONE_LABEL[kind];
  if (doneLabel && counts.sent > 0) {
    out.push({
      key: "done",
      value: n(counts.sent),
      label: doneLabel,
      tone: "ok",
      title: kind === "send_message" ? "Messages this step delivered." : "Actions this step completed.",
    });
  }

  // Rates are suppressed when the send predates tracking: opened === 0 and
  // clicked === 0 on a step that sent is an absence of data, and "0% opened"
  // would read as a failure.
  if (isSend && counts.sent > 0 && (counts.opened > 0 || counts.clicked > 0)) {
    const open = ratePct(counts.opened, counts.sent);
    const click = ratePct(counts.clicked, counts.sent);
    if (open != null) {
      out.push({
        key: "opened",
        value: `${open}%`,
        label: "opened",
        tone: "ok",
        title: `Unique contacts who opened, over messages sent. ${OPEN_RATE_CAVEAT}`,
      });
    }
    if (click != null) {
      out.push({
        key: "clicked",
        value: `${click}%`,
        label: "clicked",
        tone: "ok",
        title: "Unique contacts who clicked a link, over messages sent.",
      });
    }
  }

  if (counts.failed > 0) {
    out.push({
      key: "failed",
      value: n(counts.failed),
      label: "failed",
      tone: "risk",
      title: "The send was attempted and the provider rejected it.",
    });
  }
  if (counts.skipped > 0) {
    out.push({
      key: "skipped",
      value: n(counts.skipped),
      label: "auto-skipped",
      tone: "neutral",
      title: "The engine held these back — unsubscribed, do-not-contact, frequency-capped, goal already met, exit rule, or no address on file.",
    });
  }
  if (counts.waitingHere > 0) {
    out.push({
      key: "here",
      value: n(counts.waitingHere),
      label: "here now",
      tone: "info",
      title: "Enrollments parked on this step right now.",
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Branch footer                                                       */
/* ------------------------------------------------------------------ */

export interface BranchOutcome {
  label: string;
  /** null = the engine records nothing here, so there is no number to show. */
  value: string | null;
}

export interface BranchFooter {
  yes: BranchOutcome;
  no: BranchOutcome;
  /** Why the cells look the way they do — the full explanation, for a title. */
  note: string;
  /** The same thing at node-card width, shown only when there is no number to
   * show. Null when the cells carry real counts and speak for themselves. */
  shortNote: string | null;
}

/**
 * The two-column outcome footer on a branching node. Route labels are read off
 * the graph by the caller, so the copy stays true when someone rewires.
 *
 * A/B splits have real per-branch counts (the engine writes a `split` action
 * carrying the branch it rolled). A CONDITION writes no row at all — it just
 * jumps — so it has no counts, and inventing a split here would be the exact
 * fabrication rule 1 forbids.
 */
export function branchFooter({
  kind,
  counts,
  yesTarget,
  noTarget,
}: {
  kind: "condition" | "split";
  counts: NodeCounts;
  /** Label of the step the true/A handle leads to, or null when it ends. */
  yesTarget: string | null;
  noTarget: string | null;
}): BranchFooter {
  const end = "ends the flow";
  if (kind === "split") {
    const rolled = counts.branchA > 0 || counts.branchB > 0;
    return {
      yes: { label: `A → ${yesTarget ?? end}`, value: rolled ? n(counts.branchA) : null },
      no: { label: `B → ${noTarget ?? end}`, value: rolled ? n(counts.branchB) : null },
      note: rolled
        ? "Each contact is assigned once, at random, and always rolls the same way."
        : "Counts appear once contacts start rolling down a branch.",
      shortNote: rolled ? null : "nobody has rolled yet",
    };
  }
  return {
    yes: { label: `Yes → ${yesTarget ?? end}`, value: null },
    no: { label: `No → ${noTarget ?? end}`, value: null },
    note: "A condition routes without logging a row, so it has no per-branch counts — read the counters on the two steps below.",
    shortNote: "per-branch counts aren't recorded",
  };
}

/* ------------------------------------------------------------------ */
/* Inspector rail                                                      */
/* ------------------------------------------------------------------ */

/** One line of the "Currently in flow" card. */
export interface FlowFact {
  label: string;
  value: string;
  hint?: string;
}

export interface InFlowInput {
  /** Enrollments parked on a step, summed across the flow. */
  waiting: number;
  awaitingApproval: number;
  completed: number;
  goalMet: number;
  /** 0–1, or null when nothing has enrolled. */
  conversionRate: number | null;
  hasGoal: boolean;
}

/** Empty is a state, not an error: a flow nobody is in says so in one line. */
export function inFlowRows(i: InFlowInput): { rows: FlowFact[]; empty: string | null } {
  if (i.waiting === 0 && i.awaitingApproval === 0 && i.completed === 0) {
    return { rows: [], empty: "Nobody is in this flow right now, and none has finished it." };
  }
  const rows: FlowFact[] = [
    { label: "Waiting at a step", value: n(i.waiting), hint: "Parked mid-flow, waiting on a delay or a branch." },
    { label: "Awaiting approval", value: n(i.awaitingApproval), hint: "Drafted messages a person has to release." },
    { label: "Completed", value: n(i.completed) },
  ];
  if (i.hasGoal) {
    rows.push({
      label: "Converted",
      value: n(i.goalMet),
      hint:
        i.conversionRate == null
          ? "Nobody has enrolled yet."
          : `${Math.round(i.conversionRate * 100)}% of everyone this flow has enrolled.`,
    });
  } else {
    rows.push({ label: "Converted", value: "No goal set", hint: "Set a conversion goal to measure what this flow is for." });
  }
  return { rows, empty: null };
}

export const APPROVAL_RAIL_EMPTY = "Nothing waiting. Drafts appear here when the flow runs.";

/**
 * One muted line of a queued draft, at the width a 300px rail has. The stored
 * body is an HTML snapshot — rendering it whole (which the full approvals panel
 * does, correctly, at modal width) makes the rail unreadable.
 */
export function approvalPreview(html: string | null | undefined, max = 90): string {
  if (!html) return "No message body.";
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "No message body.";
  if (text.length <= max) return text;
  // Cut on a word boundary so the ellipsis doesn't land mid-word.
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
