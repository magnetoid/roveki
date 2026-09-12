import { appLocale } from "@/lib/format";
/**
 * The sales-analytics narration — every sentence /analytics/sales reads aloud.
 *
 * ADR 0016: a narrated number is one the SQL computed and the page reads out.
 * The pipeline verdict at the top of the screen ("deals are being created
 * faster than they close") is therefore arithmetic, not a model call — the
 * model is an optional, graceful-off dependency and this headline is not.
 *
 * It also has to be arithmetic because the claims are falsifiable. "Three
 * months running" is only true of COMPLETED months: the last bucket in the
 * six-month series is the current, partial month, and counting it would fire
 * the silting warning for most of every month, on the strength of a month that
 * has not finished closing anything yet. That rule lives here, with a test, so
 * it cannot quietly regress into a sentence nobody checks.
 *
 * Pure module: no imports, no I/O.
 */

/** The label the SQL substitutes when `reason_lost` was left blank. Lives here
 *  because the page has to RECOGNISE it — "no reason recorded" is a data-quality
 *  finding, not a loss reason, and the caption says so instead. */
export const NO_REASON_RECORDED = "No reason recorded";

/** Completed months of created-over-closed before the flow is called "silting
 *  up". One month is weather; two is a trend the page is willing to name. */
export const SILTING_STREAK_MONTHS = 2;

/** Percentage points. Below this a win-rate move is rounding, not recovery. */
export const WIN_RATE_FLAT_BAND_PTS = 3;

/** How many loss reasons get their own bar before the tail is folded into
 *  "Other". `reason_lost` is free text, so the tail is unbounded. */
export const LOSS_REASON_ROWS = 4;

export interface MonthFlow {
  /** "YYYY-MM", oldest first. */
  month: string;
  created: number;
  closed: number;
}

/** Deals that reached a terminal stage inside one window. */
export interface CloseWindow {
  won: number;
  lost: number;
}

export interface LossReasonCount {
  reason: string;
  count: number;
}

export interface LossBar extends LossReasonCount {
  /** Share of ALL lost deals, 0-100, rounded. */
  share: number;
  /** Set on the folded row: how many distinct reasons it stands for. */
  foldedReasons?: number;
}

export interface SalesCopyInput {
  totalDeals: number;
  openCount: number;
  wonCount: number;
  lostCount: number;
  /** won / (won + lost), all time. Null when nothing has closed. */
  winRate: number | null;
  monthly: MonthFlow[];
  /** "YYYY-MM" of the current, partial month in store time. */
  currentMonth: string;
  /** Terminal transitions in the last 90 days. */
  recent: CloseWindow;
  /** Terminal transitions in the 90 days before those. */
  prior: CloseWindow;
  /** Highest-ranked loss reason, already case-merged. Null when nothing is lost. */
  topLossReason: LossReasonCount | null;
  /** Open deals whose expected close date is already in the past. */
  overdueExpectedClose: number;
  /** Open deals carrying no expected close date at all. */
  missingExpectedClose: number;
}

export interface SalesNarrative {
  /** The bold opening clause of the answer. */
  lead: string;
  /** The because-clause beneath it. */
  support: string;
  /** True when the created-vs-closed panel earns its warning flag. */
  silting: boolean;
  /** Completed months, most recent first, where created beat closed. */
  siltingStreak: number;
  /** The finding printed under the created-vs-closed bars. */
  flowCaption: string;
  /** The finding printed under the loss-reason bars. */
  lossCaption: string;
}

/* ------------------------------------------------------------- formatting --- */

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const num = (n: number) => n.toLocaleString(appLocale());

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;

const openDeals = (n: number) => `${num(n)} open ${n === 1 ? "deal" : "deals"}`;

/**
 * "Jun", or "Jun ’25" when the six-month window straddles a year boundary and a
 * bare month name would be ambiguous. Labels are computed for the whole series
 * at once precisely so that decision is made once, from the range.
 */
export function monthLabels(months: string[]): string[] {
  const withYear = new Set(months.map((m) => m.slice(0, 4))).size > 1;
  return months.map((m) => {
    const name = MONTH_NAMES[Number(m.slice(5, 7)) - 1];
    if (!name) return m;
    return withYear ? `${name} ’${m.slice(2, 4)}` : name;
  });
}

/** The months that have actually finished. "YYYY-MM" sorts lexically. */
export function completedMonths(monthly: MonthFlow[], currentMonth: string): MonthFlow[] {
  return monthly.filter((m) => m.month < currentMonth);
}

/** Trailing run of COMPLETED months where more deals opened than closed. */
export function siltingStreak(monthly: MonthFlow[], currentMonth: string): number {
  const done = completedMonths(monthly, currentMonth);
  let streak = 0;
  for (let i = done.length - 1; i >= 0; i--) {
    if (done[i].created > done[i].closed) streak++;
    else break;
  }
  return streak;
}

/* ----------------------------------------------------------- loss reasons --- */

/**
 * Case-insensitive merge of free-text loss reasons. Reps type "No response",
 * "no response" and "No Response" into the same optional input; three bars for
 * one reason is a ranking artefact, not a finding. The most-used spelling wins
 * the display label, ties broken alphabetically so the output is stable.
 */
export function mergeLossReasons(rows: LossReasonCount[]): LossReasonCount[] {
  const merged = new Map<string, { reason: string; count: number; spellings: Map<string, number> }>();
  for (const r of rows) {
    const key = r.reason.trim().toLowerCase();
    if (!key) continue;
    let m = merged.get(key);
    if (!m) {
      m = { reason: r.reason.trim(), count: 0, spellings: new Map() };
      merged.set(key, m);
    }
    m.count += r.count;
    m.spellings.set(r.reason.trim(), (m.spellings.get(r.reason.trim()) ?? 0) + r.count);
  }
  return [...merged.values()]
    .map((m) => ({
      reason: [...m.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
      count: m.count,
    }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/**
 * Top N reasons plus one folded "Other" row. Without the cap a store whose reps
 * type a fresh sentence into every lost dialog renders fifty bars of one.
 */
export function topLossReasons(rows: LossReasonCount[], lostTotal: number, topN = LOSS_REASON_ROWS): LossBar[] {
  const share = (n: number) => (lostTotal > 0 ? Math.round((n / lostTotal) * 100) : 0);
  const head = rows.slice(0, topN).map((r) => ({ reason: r.reason, count: r.count, share: share(r.count) }));
  const tail = rows.slice(topN);
  if (tail.length === 0) return head;
  const count = tail.reduce((a, r) => a + r.count, 0);
  return [
    ...head,
    {
      reason: `Other (${tail.length} ${tail.length === 1 ? "reason" : "reasons"})`,
      count,
      share: share(count),
      foldedReasons: tail.length,
    },
  ];
}

/* --------------------------------------------------------------- sentences --- */

function windowRate(w: CloseWindow): number | null {
  const closed = w.won + w.lost;
  return closed > 0 ? w.won / closed : null;
}

/**
 * The win-rate clause. The headline figure is the all-time rate — that is the
 * number in the KPI cell — and the TREND is stated separately as two named
 * 90-day windows, because "up 4%" over a rate is ambiguous between percentage
 * points and a relative change, and the reader should not have to guess.
 */
export function winRateClause(i: SalesCopyInput): string {
  if (i.winRate == null) return "Nothing has closed yet, so there is no win rate to judge the pipeline by.";
  const allTime = pct(i.winRate);
  const basis = `${num(i.wonCount)} won and ${num(i.lostCount)} lost`;
  const cur = windowRate(i.recent);
  const before = windowRate(i.prior);
  if (cur == null) return `Win rate is ${allTime} across ${basis}, but nothing has closed in the last 90 days.`;
  if (before == null) {
    return `Win rate is ${allTime} across ${basis}, with no earlier 90-day window to compare it against.`;
  }
  const move = Math.round(cur * 100) - Math.round(before * 100);
  const trend =
    Math.abs(move) < WIN_RATE_FLAT_BAND_PTS
      ? `Win rate holds at ${allTime} all time`
      : move > 0
        ? `Win rate is ${allTime} all time and improving`
        : `Win rate is ${allTime} all time but slipping`;
  return `${trend} — ${pct(cur)} over the last 90 days against ${pct(before)} in the 90 before those.`;
}

/** What the ranked loss list says, or nothing when it says nothing. */
export function lossClause(i: SalesCopyInput): string | null {
  const top = i.topLossReason;
  if (!top || i.lostCount === 0) return null;
  if (top.reason === NO_REASON_RECORDED) {
    return `Most lost deals — ${num(top.count)} of ${num(i.lostCount)} — have no reason recorded against them.`;
  }
  return `“${top.reason}” is the most common reason deals are lost, behind ${num(top.count)} of ${num(i.lostCount)}.`;
}

/** Whether the open book is dated at all, and whether those dates have passed. */
export function expectedCloseClause(i: SalesCopyInput): string {
  if (i.openCount === 0) return "no deals are open";
  if (i.overdueExpectedClose > 0) {
    const n = i.overdueExpectedClose;
    return `${openDeals(n)} already past ${n === 1 ? "its" : "their"} expected close date`;
  }
  if (i.missingExpectedClose >= i.openCount) {
    return `no open deal has an expected close date, so nothing here is overdue on paper`;
  }
  if (i.missingExpectedClose > 0) {
    return `${num(i.missingExpectedClose)} of ${num(i.openCount)} open deals have no expected close date, so nothing here is overdue on paper`;
  }
  return "every open deal is still inside its expected close date";
}

/**
 * Why an unassigned row is flagged. It is not a rep with a light week — it is a
 * gap: nobody is being measured on those deals and nobody is chasing them.
 */
export function unownedClause(openCount: number): string | null {
  if (openCount <= 0) return null;
  return openCount === 1
    ? "1 open deal has no owner, so nobody is following it up."
    : `${num(openCount)} open deals have no owner, so nobody is following them up.`;
}

export function salesNarrative(i: SalesCopyInput): SalesNarrative {
  const streak = siltingStreak(i.monthly, i.currentMonth);
  const silting = streak >= SILTING_STREAK_MONTHS;
  const closedTotal = i.wonCount + i.lostCount;
  const done = completedMonths(i.monthly, i.currentMonth);
  const quiet = done.length === 0 || done.every((m) => m.created === 0 && m.closed === 0);

  const lead =
    i.totalDeals === 0
      ? "No deals have been created yet."
      : closedTotal === 0
        ? `Nothing has closed yet — ${openDeals(i.openCount)} and no win rate to judge them by.`
        : silting
          ? `Deals are being created faster than they close — ${streak} months running.`
          : quiet
            ? "The pipeline has been quiet — nothing opened or closed in any completed month of the last six."
            : streak === 1
              ? "More deals opened than closed last month, which is not yet a trend."
              : "The pipeline is clearing as fast as it fills.";

  const support = [winRateClause(i), lossClause(i)].filter(Boolean).join(" ");

  const active = i.monthly.some((m) => m.created > 0 || m.closed > 0);
  const flowHead = silting
    ? `Created has outpaced closed for ${streak} months`
    : streak === 1
      ? "Created edged ahead of closed last month"
      : "Created and closed have kept pace";
  const flowCaption = active
    ? `${flowHead} — ${expectedCloseClause(i)}.`
    : "No deals were created or closed in the last 6 months.";

  const top = i.topLossReason;
  const lossCaption =
    !top || i.lostCount === 0
      ? "No lost deals yet."
      : top.reason === NO_REASON_RECORDED
        ? "Most lost deals have no reason recorded — this ranking is only as good as what gets typed into the lost dialog."
        : `“${top.reason}” is behind ${num(top.count)} of ${num(i.lostCount)} lost deals (${Math.round(
            (top.count / i.lostCount) * 100,
          )}%).`;

  return { lead, support, silting, siltingStreak: streak, flowCaption, lossCaption };
}
