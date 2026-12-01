import { appLocale } from "@/lib/format";
/**
 * The Contacts answer — the sentence at the top of /contacts.
 *
 * Deterministic by design, for the same reason `briefing-copy.ts` is: ADR 0016
 * says a narrated number is one the SQL computed and the page only reads aloud.
 * The contact book opens with a claim about two queues, and that claim must be
 * true whether or not an AI key is configured — external-dependency features are
 * graceful-off (charter), and the headline is not a feature that may be absent.
 *
 * The rule the wording encodes: a clause about an empty queue is OMITTED, never
 * zeroed. "0 are in a reorder window" is noise dressed as information; saying
 * nothing about the reorder queue, and then saying the book is calm when both
 * queues are empty, is the honest shape.
 *
 * Pure module: no imports, no I/O, no formatting of money (the caller passes
 * money already formatted in the store's currency, because that needs Intl and
 * the project's "show pennies" setting, neither of which belongs in the copy).
 */

export interface ContactsAnswerInput {
  /** Rows in the whole book, ignoring every filter. */
  total: number;
  /** Rows the current filter matches. Equal to `total` when unfiltered. */
  shown: number;
  /** Human names of the filters in play, in reading order. Empty = unfiltered. */
  activeFilters: string[];
  /** Contacts whose reorder is overdue OR due soon. */
  reorderDue: number;
  /** The subset of those that are already overdue. */
  reorderOverdue: number;
  /** Lifecycle At-Risk on the VIP frequency band. */
  atRiskVip: number;
  /** Historical spend behind the reorder queue, PRE-FORMATTED ("£41.2k"). */
  reorderStake: string | null;
  /** Historical spend behind the at-risk VIPs, PRE-FORMATTED ("£31.4k"). */
  atRiskStake: string | null;
  /** False while the Online store switch is off: no reorder queue, no spend.
   *  Defaults to true. */
  storeOn?: boolean;
}

export interface ContactsAnswer {
  eyebrow: string;
  /** The bold opening clause — the size of what you are looking at. */
  leadStrong: string;
  /** The rest of the lead: what in it needs attention. */
  leadRest: string;
  /** The because-clause, or null when there is nothing honest to add. */
  support: string | null;
  /** True when the page has nothing to list because the store is empty. */
  empty: boolean;
}

const n = (v: number) => v.toLocaleString(appLocale());

const contacts = (v: number) => `${n(v)} contact${v === 1 ? "" : "s"}`;

/** "a, b and c" — an Oxford-less list, which is how the rest of the app reads. */
function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "411 are in a reorder window — 168 of them already overdue". */
function reorderClause(due: number, overdue: number): string | null {
  if (due <= 0) return null;
  const head = `${n(due)} ${due === 1 ? "is" : "are"} in a reorder window`;
  if (overdue <= 0) return head;
  // "1 is in a reorder window — 1 of them already overdue" is arithmetic, not
  // English: when the whole queue is late, say so as a whole.
  if (overdue >= due) return `${head} — all of them already overdue`;
  return `${head} — ${n(overdue)} of them already overdue`;
}

/** "7 VIP accounts have gone quiet". */
function vipClause(atRisk: number): string | null {
  if (atRisk <= 0) return null;
  return `${n(atRisk)} VIP account${atRisk === 1 ? " has" : "s have"} gone quiet`;
}

export function contactsAnswer(i: ContactsAnswerInput): ContactsAnswer {
  const eyebrow = "Your contact book";
  const storeOn = i.storeOn !== false;

  // Nothing synced yet. The page is not "0 contacts" — it is unstarted, and the
  // sentence should say what to do rather than report an empty count.
  if (i.total <= 0) {
    return {
      eyebrow,
      leadStrong: "No contacts yet.",
      leadRest: "Sync your store from Connections, then recompute analytics to fill the book.",
      support: null,
      empty: true,
    };
  }

  // A filtered view is answering a different question — "what is in this slice",
  // not "what needs attention across the book" — so the queue clauses drop and
  // the count carries the comparison to the whole book instead.
  if (i.activeFilters.length > 0) {
    return {
      eyebrow,
      leadStrong: `${n(i.shown)} of ${contacts(i.total)}.`,
      leadRest:
        i.shown === 0
          ? `Nothing matches ${list(i.activeFilters)} — widen the filters, or clear them to see the whole book.`
          : `Filtered by ${list(i.activeFilters)}.`,
      support: storeOn
        ? "Spend is ex-VAT. Clearing the filters returns the whole book."
        : "Clearing the filters returns the whole book.",
      empty: false,
    };
  }

  // No store behind the book: no reorder queue or VIP clause to read out.
  if (!storeOn) {
    return {
      eyebrow,
      leadStrong: `${contacts(i.total)}.`,
      leadRest: "Search, filter or sort them below.",
      support: null,
      empty: false,
    };
  }

  const clauses = [reorderClause(i.reorderDue, i.reorderOverdue), vipClause(i.atRiskVip)].filter(
    (c): c is string => c != null,
  );

  const leadRest =
    clauses.length === 0
      ? "Nothing is in a reorder window and no VIP has gone quiet — the book is calm."
      : clauses.length === 1
        ? `${clauses[0]}. It is one click away below.`
        : `${clauses[0]} and ${clauses[1]}. Both are one click away below.`;

  // The money behind each queue, and only the queues that exist. A stake is
  // quoted only when the caller actually has one to quote.
  const stakes: string[] = [];
  if (i.reorderDue > 0 && i.reorderStake) stakes.push(`the reorder queue is worth ${i.reorderStake} of past spend`);
  if (i.atRiskVip > 0 && i.atRiskStake) stakes.push(`the at-risk VIPs ${i.atRiskStake}`);
  const support =
    stakes.length > 0
      ? `Spend is ex-VAT — ${stakes.join("; ")}.`
      : "Spend is ex-VAT, and reorder timing comes from each contact's own cycle.";

  return {
    eyebrow,
    leadStrong: `${contacts(i.total)}.`,
    leadRest,
    support,
    empty: false,
  };
}
