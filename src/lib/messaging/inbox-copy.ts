/**
 * The inbox's narrated sentences — the half of the copilot rail that is
 * arithmetic rather than model output.
 *
 * ADR 0016: a narrated number is one the SQL computed and the page reads aloud.
 * The copilot prompt is explicitly told never to invent facts, orders or prices,
 * so "21 days overdue on a 41-day cycle" cannot come from it — it has to be
 * composed here, from columns `customer_metrics` already holds. The practical
 * consequence is that the rail says something useful about the account whether
 * or not AI is switched on, which is what the charter's graceful-off posture
 * asks for.
 *
 * Pure module: no imports, no I/O. The one time-dependent function takes `nowMs`
 * as a defaulted parameter — the `londonToday(now = new Date())` shape this
 * codebase already uses — so tests pin the clock and a caller's render body
 * never contains the impure call itself (react-hooks/purity).
 */

/* ------------------------------------------------------------- standing --- */

export interface AccountStandingInput {
  /** customer_metrics.reorder_status — overdue | due_soon | coming_up | not_yet | unknown. */
  reorderStatus: string | null;
  /** customer_metrics.days_until_due — negative means already overdue. */
  daysUntilDue: number | null;
  /** customer_metrics.median_interpurchase_days. */
  medianCycleDays: number | null;
  /** customer_metrics.reorder_confidence — high | medium | low. */
  reorderConfidence: string | null;
}

/**
 * The cycle clause is gated on confidence because that column exists precisely
 * to stop a quarterly buyer's due date being stated as flatly as a weekly
 * clinic's. A low-confidence median is still a number; it is just not one worth
 * putting in a sentence a rep is about to repeat to the customer.
 */
const CYCLE_CONFIDENCE = new Set(["high", "medium"]);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * One sentence about where this account stands on its reorder rhythm, or null
 * when there is nothing honest to say — a first-time buyer and an account whose
 * cadence we have not established both get silence rather than a hedge.
 */
export function accountStanding(i: AccountStandingInput): string | null {
  const cycle =
    i.medianCycleDays != null && i.reorderConfidence != null && CYCLE_CONFIDENCE.has(i.reorderConfidence)
      ? ` on a ${Math.round(i.medianCycleDays)}-day cycle`
      : "";

  const d = i.daysUntilDue == null ? null : Math.round(i.daysUntilDue);

  if (i.reorderStatus === "overdue") {
    if (d == null) return `They are overdue to reorder${cycle}.`;
    return `They are ${plural(Math.abs(d), "day")} overdue to reorder${cycle}.`;
  }
  if (i.reorderStatus === "due_soon" || i.reorderStatus === "coming_up") {
    if (d == null) return null;
    if (d <= 0) return `Their next order is due today${cycle}.`;
    return `Their next order is due in ${plural(d, "day")}${cycle}.`;
  }
  return null;
}

/* ------------------------------------------------------------- grounding --- */

/**
 * The caption above the AI draft: what the suggestion is standing on.
 *
 * This is the thesis of the whole rail. A drafted reply is only trustworthy if
 * the reader can see what it was written against, and that has to be arithmetic
 * over a queried count — never a claim the model makes about itself.
 *
 * `lastOrderAt` is the second half of the same question: a paid-order count with
 * no dated order behind it comes from a metrics row that has never been
 * recomputed, and grounding a draft in orders we cannot date is exactly the
 * confident-sounding lie this caption exists to prevent.
 */
export function groundingCaption(paidOrders: number | null, lastOrderAt: string | Date | null): string {
  if (!paidOrders || paidOrders <= 0 || !lastOrderAt) return "no order history to ground this in";
  return `grounded in ${plural(paidOrders, "order")}`;
}

/* ------------------------------------------------------------------ calls --- */

/**
 * Talk time for a logged call chip: "45 sec" / "4 min" / "1 h 05 min".
 * A manually logged call has no duration anywhere in the schema, so null here
 * is the normal case rather than a missing value to paper over.
 */
export function callDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const s = Math.round(seconds);
  if (s < 60) return `${s} sec`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h} h ${String(mins % 60).padStart(2, "0")} min`;
}

/* ------------------------------------------------------------ mail health --- */

export interface MailHealthInput {
  /** Active email accounts this viewer can see. Zero → the line is omitted. */
  accounts: number;
  /** Newest `last_polled_at` across them; null when none has ever polled. */
  lastPolledAt: string | Date | null;
  /** How many of those accounts currently carry a `last_error`. */
  erroring: number;
}

export interface MailHealth {
  /** DataHealth's three states, so the inbox colours freshness like every other screen. */
  state: "ok" | "warn" | "stale";
  /** "Mail last checked 4 min ago". */
  line: string;
  /** The erroring-mailbox sentence, or null. */
  error: string | null;
}

/**
 * Freshness of the IMAP poller, as the conversation list's footer says it.
 *
 * A dead poller is otherwise completely invisible on this screen: the list
 * simply stops growing, which looks exactly like a quiet morning. The 30-minute
 * warn window is the poll cadence plus a miss — one skipped tick is noise, two
 * is a question — and anything past two hours is stale rather than merely late.
 */
export function mailFreshness(h: MailHealthInput, nowMs: number = Date.now()): MailHealth | null {
  if (h.accounts <= 0) return null;
  const polledMs = h.lastPolledAt ? new Date(h.lastPolledAt).getTime() : null;
  const ageMin = polledMs == null || Number.isNaN(polledMs) ? null : Math.max(0, Math.round((nowMs - polledMs) / 60_000));

  const state: MailHealth["state"] = ageMin == null ? "stale" : ageMin <= 30 ? "ok" : ageMin <= 120 ? "warn" : "stale";
  const line = ageMin == null ? "Mail has never been checked" : `Mail last checked ${agePhrase(ageMin)}`;
  const error =
    h.erroring > 0
      ? `${h.erroring} mailbox${h.erroring === 1 ? " is" : "es are"} erroring — check Settings → Mailboxes`
      : null;

  return { state, line, error };
}

/** "just now" / "4 min ago" / "3 h ago" / "2 days ago" — from whole minutes. */
function agePhrase(minutes: number): string {
  if (minutes < 1) return "just now";
  // "min" and "h" are unit abbreviations, so they don't take a plural s.
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${plural(Math.floor(hours / 24), "day")} ago`;
}
