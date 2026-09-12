/**
 * Ranking and valuation for the My Day worklist — the pure half.
 *
 * The screen's whole claim is that its order is defensible: "9 things worth
 * doing today, £9,340 at stake" is only honest if each row's number is a real
 * figure and the order follows from it. This module owns that arithmetic so it
 * can be tested without a database, and so the rule behind any row's position
 * can be read in one place rather than inferred from a 200-line SQL union.
 *
 * Money is in pence throughout, as integers. Doing this in floats over four
 * sources invites a total that disagrees with the rows above it by a penny.
 */

export type WorkKind = "deal" | "reply" | "reorder" | "task";

export interface WorkRow {
  /** Stable across renders and unique per row — the snooze key. */
  key: string;
  kind: WorkKind;
  title: string;
  /** Money that moves if this is acted on, in pence. Null when genuinely
   *  unknown — an unrecognised sender has no basket history, and inventing one
   *  would put a made-up number in the headline total. */
  valuePence: number | null;
  /** How overdue, in days. 0 = due now, negative = not yet due. Used only to
   *  break ties and to word the badge; it never outranks money. */
  overdueDays: number;
  done?: boolean;
}

/**
 * Order: money first, then urgency, then the key so the list is stable.
 *
 * Money leads because that is what the page promises. Urgency only separates
 * rows worth the same, which in practice means the valueless ones — a new lead's
 * first message and an unlinked task both sit at null, and among those the one
 * that has waited longest goes first.
 *
 * Valued rows always outrank valueless ones. A £4,200 stalled deal above an
 * unattributed chat question is the correct reading of "ranked by value", even
 * when the chat has waited longer.
 */
export function rankWork(rows: WorkRow[]): WorkRow[] {
  return [...rows].sort((a, b) => {
    // Done rows sink, whatever they were worth — they are kept on screen as a
    // record of progress, not as work.
    if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;

    const av = a.valuePence;
    const bv = b.valuePence;
    if (av !== bv) {
      if (av == null) return 1;
      if (bv == null) return -1;
      return bv - av;
    }
    if (a.overdueDays !== b.overdueDays) return b.overdueDays - a.overdueDays;
    return a.key.localeCompare(b.key);
  });
}

/** The headline total: what the OPEN rows are worth together. Done work is
 *  excluded — it is no longer at stake, it has been banked. */
export function totalAtStake(rows: WorkRow[]): number {
  return rows.reduce((sum, r) => (r.done ? sum : sum + (r.valuePence ?? 0)), 0);
}

/** Open rows only. The headline counts work, not history. */
export function openCount(rows: WorkRow[]): number {
  return rows.filter((r) => !r.done).length;
}

/**
 * "9 things worth doing today · £9,340 at stake".
 *
 * The money half is dropped entirely when nothing carries a value, rather than
 * rendered as "£0 at stake" — a day of unvalued replies is not a day worth
 * nothing, and saying so would be the page's first lie.
 */
export function worklistHeadline(rows: WorkRow[], money: (pence: number) => string): string {
  const n = openCount(rows);
  if (n === 0) return "Nothing left on your list today";
  const total = totalAtStake(rows);
  const head = `${n} ${n === 1 ? "thing" : "things"} worth doing today`;
  return total > 0 ? `${head} · ${money(total)} at stake` : head;
}

/**
 * The sentence under the headline: which sources the list is drawn from, and
 * what clearing the top of it would achieve.
 *
 * Names only the kinds actually present. A list with no deals should not
 * mention deals — the reader would look for one.
 */
export function worklistSupport(rows: WorkRow[], money: (pence: number) => string): string {
  const open = rows.filter((r) => !r.done);
  if (open.length === 0) {
    const done = rows.length - open.length;
    return done > 0
      ? `All ${done} cleared. Anything snoozed comes back tomorrow morning.`
      : "Nothing is waiting on you.";
  }

  const KIND_NOUN: Record<WorkKind, string> = {
    reorder: "reorders",
    deal: "deals",
    task: "tasks",
    reply: "replies",
  };
  const present = (["reorder", "deal", "task", "reply"] as const).filter((k) =>
    open.some((r) => r.kind === k),
  );
  const sources = present.map((k) => KIND_NOUN[k]);
  const list =
    sources.length === 1
      ? sources[0]
      : `${sources.slice(0, -1).join(", ")} and ${sources[sources.length - 1]}`;

  const top = rankWork(open).slice(0, 3);
  const topValue = top.reduce((s, r) => s + (r.valuePence ?? 0), 0);
  const lead = `Ranked by value and urgency across ${list}.`;
  return topValue > 0
    ? `${lead} The top three carry ${money(topValue)} of it.`
    : lead;
}
