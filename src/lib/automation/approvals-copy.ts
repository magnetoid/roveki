/**
 * The approval queue's narrated copy — every sentence the /automation/approvals
 * screen says, computed from queried counts.
 *
 * Pure by design (ADR 0016), for the same reason builder-copy.ts is: the queue
 * renders inside a "use client" panel, so wording assembled inline would be
 * untestable and would drift between the page header and the card it describes.
 * Nothing here does I/O, formats money or READS THE CLOCK — elapsed days arrive
 * already measured, which is also what keeps the client panel out of
 * react-hooks/purity's way.
 *
 * Two honesty rules this file exists to hold:
 *
 *   - A DRAFT NEVER EXPIRES. The design this screen came from promised an
 *     expiry countdown ("expires in 2 days") and a sweep that skips unattended
 *     drafts after three days. Neither exists: recoverStaleActions() only
 *     touches rows already flipped to 'approved', so a pending_approval row sits
 *     in the queue until a person acts. So the copy states elapsed waiting time
 *     and says outright that nothing ages it out. Shipping the countdown would
 *     have been a UI promise the engine breaks.
 *
 *   - THE SKIP FLAGS ARE A PREDICTION, NOT A VERDICT. They are read off the
 *     local consent mirrors and the cap counter; approveAction() re-checks goal,
 *     exit rule, consent and cap for real at send time and can skip a row this
 *     screen showed as clear. Hence "will skip", never "blocked".
 */
import type { Tone } from "@/components/briefing/tone";

/** Why a queued draft is predicted to be skipped rather than sent. */
export type BlockReason = "do_not_contact" | "unsubscribed" | "over_cap" | null;

/** The project-wide frequency cap, as getProjectPreferences() reports it. */
export interface CapSettings {
  enabled: boolean;
  maxSends: number;
  periodDays: number;
}

/** Everything the headline block is computed from. One shape so the lead, the
 *  support sentences and the freshness rail can never disagree about the queue. */
export interface QueueTotals {
  waiting: number;
  /** Distinct automations drafting into the queue. */
  flows: number;
  doNotContact: number;
  unsubscribed: number;
  /** Rows over the cap. Always 0 when the cap is off or the flow is exempt. */
  capped: number;
  /** Whole days the oldest draft has waited; null when the queue is empty. */
  oldestDays: number | null;
  cap: CapSettings;
}

/** The most a single "Approve all" click may dispatch. Each approval runs two
 *  criteria matches, a consent gate, a cap count and a provider send, so the
 *  batch is bounded to something that finishes inside a function's lifetime —
 *  a queue larger than this is cleared in passes, oldest first. */
export const BULK_APPROVE_MAX = 25;

/* ------------------------------------------------------------------ */
/* Headline                                                            */
/* ------------------------------------------------------------------ */

/** The answer sentence. Names the count and, when the queue spans more than one
 *  flow, that fact — because "6 waiting" from six automations is a different
 *  morning's work from six drafts of one campaign. */
export function approvalsHeadline(t: Pick<QueueTotals, "waiting" | "flows">): string {
  if (t.waiting === 0) return "Nothing is waiting. Every automation draft has been approved, edited or skipped.";
  const head = t.waiting === 1 ? "1 message is waiting for you" : `${t.waiting} messages are waiting for you`;
  return t.flows > 1 ? `${head}, across ${t.flows} automations.` : `${head}.`;
}

/**
 * The because-clause, assembled sentence by sentence and in this order: the
 * policy that governs the whole queue, then the rows that will not survive it,
 * then how long the queue has been sitting. A sentence whose count is zero is
 * omitted rather than printed — "0 will be skipped" reads as a warning.
 */
export function approvalsSupport(t: QueueTotals): string {
  const out = ["Nothing sends until you approve it — automations only draft."];

  const consent = t.doNotContact + t.unsubscribed;
  if (consent > 0) {
    const parts: string[] = [];
    if (t.unsubscribed > 0) parts.push(`${t.unsubscribed} unsubscribed`);
    if (t.doNotContact > 0) parts.push(`${t.doNotContact} do-not-contact`);
    out.push(`${consent} will be skipped on approval: ${parts.join(", ")}.`);
  }

  if (t.cap.enabled && t.capped > 0) {
    out.push(
      `${t.capped} ${t.capped === 1 ? "is" : "are"} over the frequency cap ` +
        `(max ${t.cap.maxSends} sends per ${t.cap.periodDays} days) and will be skipped.`,
    );
  }

  // Only worth saying once it has actually been sitting: at a day old the
  // absence of an expiry is a detail, at three days it is the point.
  if (t.oldestDays != null && t.oldestDays >= 3) {
    out.push(
      `The oldest has been waiting ${t.oldestDays} days — nothing expires a draft, so it sits here until someone acts.`,
    );
  }

  return out.join(" ");
}

/** The freshness rail's note. Says the cap is OFF rather than omitting it: an
 *  absent throttle is the fact a reviewer approving in bulk needs. */
export function capNote(cap: CapSettings): string {
  return cap.enabled
    ? `Frequency cap: ${cap.maxSends} sends per ${cap.periodDays} days.`
    : "Frequency cap is off — nothing throttles these sends.";
}

/** Freshness state for the oldest draft. An empty queue is fresh, not stale. */
export function oldestState(days: number | null): "ok" | "warn" | "stale" {
  if (days == null || days < 2) return "ok";
  return days >= 7 ? "stale" : "warn";
}

/* ------------------------------------------------------------------ */
/* Per-card status                                                     */
/* ------------------------------------------------------------------ */

/** How long this draft has sat. Not formatRelative(): "waiting 3 days ago" is
 *  not a sentence, and the card is stating a duration, not a moment. */
export function waitedPhrase(days: number): string {
  if (days <= 0) return "waiting since today";
  return days === 1 ? "waiting 1 day" : `waiting ${days} days`;
}

/**
 * The one status phrase in a card's header strip. Consent outranks age: a row
 * that will be skipped for consent is not interesting for having waited a week,
 * it is interesting for not being sendable at all.
 */
export function draftStatus(row: { block: BlockReason; waitedDays: number }): { text: string; tone: Tone } {
  switch (row.block) {
    case "unsubscribed":
      return { text: "will skip — unsubscribed", tone: "risk" };
    case "do_not_contact":
      return { text: "will skip — do not contact", tone: "risk" };
    case "over_cap":
      return { text: "will skip — over the frequency cap", tone: "risk" };
    default:
      break;
  }
  if (row.waitedDays >= 7) return { text: waitedPhrase(row.waitedDays), tone: "risk" };
  if (row.waitedDays >= 3) return { text: waitedPhrase(row.waitedDays), tone: "warn" };
  return { text: waitedPhrase(row.waitedDays), tone: "neutral" };
}

/**
 * The reviewer's context line. The design asked for "grounded in 14 orders ·
 * see sources", which describes provenance this system never records — the body
 * is a renderTemplate() expansion of a step the operator wrote, so there is no
 * order set behind it. What a reviewer actually needs is who they are about to
 * message, so the slot carries the contact's real trading history instead.
 * `spend` arrives pre-formatted: only the server knows the store's currency.
 */
export function orderContext(c: { paidOrders: number; spend: string; lastOrder: string | null }): string {
  if (c.paidOrders <= 0) return "No order history — this draft came from the flow's template.";
  const orders = c.paidOrders === 1 ? "1 paid order" : `${c.paidOrders} paid orders`;
  const tail = c.lastOrder ? ` · last ordered ${c.lastOrder}` : "";
  return `${orders} · ${c.spend}${tail}`;
}

/* ------------------------------------------------------------------ */
/* Bulk approve                                                        */
/* ------------------------------------------------------------------ */

/** How many of the queue one click will actually dispatch. */
export function bulkApproveCount(queued: number): number {
  return Math.min(queued, BULK_APPROVE_MAX);
}

/** The button labels what it will do, not what the queue holds: over the batch
 *  limit it says "oldest 25" rather than claiming to clear 60. */
export function bulkApproveLabel(queued: number): string {
  return queued <= BULK_APPROVE_MAX ? `Approve all (${queued})` : `Approve oldest ${BULK_APPROVE_MAX}`;
}

/** The confirm question. It sends real email, so it names the count and warns
 *  that the per-row checks still apply — some of these will not go out. */
export function bulkConfirm(count: number): string {
  const n = count === 1 ? "1 drafted message" : `${count} drafted messages`;
  return `Send ${n} now? Each is re-checked for consent and the frequency cap; any that fail those are skipped, not sent.`;
}

/** The result tally. `sent` always prints — a zero there is the news — while
 *  skipped and failed are omitted when they did not happen. */
export function bulkOutcome(r: { sent: number; skipped: number; failed: number }): string {
  const parts = [`${r.sent} sent`];
  if (r.skipped > 0) parts.push(`${r.skipped} skipped`);
  if (r.failed > 0) parts.push(`${r.failed} failed`);
  return parts.join(" · ");
}

/* ------------------------------------------------------------------ */
/* Empty state                                                         */
/* ------------------------------------------------------------------ */

/** The page's empty state explains how drafts get here, because a reader who
 *  arrives at an empty approvals queue usually wants to know what would fill it.
 *  The builder's Approvals panel keeps the terse one-liner — there the flow
 *  itself is the page subject and has already explained the mechanism. */
export const APPROVALS_EMPTY_TITLE = "Nothing awaiting approval.";
export const APPROVALS_EMPTY_BODY =
  "Approval-first automations park their drafted sends here. Turn a flow on under Automations and its first drafts appear within a cron tick.";
