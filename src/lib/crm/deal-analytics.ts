/** Sales analytics over the deals pipeline (§14) — win rate, forecast, funnel,
 * loss reasons and per-owner performance. Read-only rollups computed with raw
 * parameterized SQL; money stays numeric-string until the final Number() for
 * arithmetic (display formatting happens in the page via formatCurrency). */
import { getClient } from "@/db";
import { DEAL_STAGES, DEAL_STAGE_VALUES, isDealTerminal } from "@/lib/crm/constants";
// The display label for a blank reason and the case-merge of free-text reasons
// both live in the (pure, tested) copy module: the page has to RECOGNISE the
// blank-reason label to caption it honestly, so the string has one home.
import { NO_REASON_RECORDED, mergeLossReasons } from "@/lib/crm/sales-copy";
import { appLocale, appTimeZone } from "@/lib/format";

/** Per-stage win probability for the weighted forecast.
 * Keep in sync with STAGE_META in src/components/pipeline/pipeline-board.tsx. */
export const STAGE_WIN_PROBABILITY: Record<string, number> = {
  lead: 0.05,
  contacted: 0.1,
  sample_sent: 0.2,
  interested: 0.35,
  quote_sent: 0.55,
  awaiting: 0.7,
  first_order: 0.9,
  converted: 1,
  lost: 0,
};

export interface DealTotals {
  totalDeals: number;
  openCount: number;
  wonCount: number;
  lostCount: number;
  /** won / (won + lost); null when nothing has closed yet. */
  winRate: number | null;
  /** Sum of value across open (non-terminal) deals. */
  openValue: number;
  /** Sum of open value × stage win-probability. */
  weightedForecast: number;
  /** Average createdAt → closedAt for converted deals, in days. */
  avgDaysToClose: number | null;
}

export interface StageFunnelRow {
  stage: string;
  label: string;
  count: number;
}

export interface LossReasonRow {
  reason: string;
  count: number;
}

export interface MonthlyFlowRow {
  /** YYYY-MM */
  month: string;
  created: number;
  closed: number;
}

export interface OwnerPerformanceRow {
  ownerId: number | null;
  ownerName: string;
  openCount: number;
  openValue: number;
  weightedValue: number;
  wonLast90Count: number;
  wonLast90Value: number;
}

/** Deals that reached a terminal stage inside one window, by outcome. */
export interface CloseWindow {
  won: number;
  lost: number;
}

/** How well the open book is dated. Not a count of open deals — a deal with no
 *  expected close date can never be overdue, which is a different problem. */
export interface ExpectedCloseHealth {
  /** Open deals whose expected close date is already in the past (London). */
  overdue: number;
  /** Open deals carrying no expected close date at all. */
  missing: number;
}

export interface SalesAnalytics {
  totals: DealTotals;
  /** Current-stage counts in pipeline order (excludes lost). */
  funnel: StageFunnelRow[];
  lossReasons: LossReasonRow[];
  /** Last 6 calendar months, oldest first. */
  monthly: MonthlyFlowRow[];
  owners: OwnerPerformanceRow[];
  /** "YYYY-MM" of the current, PARTIAL month in London — the last `monthly`
   *  bucket. Callers narrating a trend must exclude it; see sales-copy.ts. */
  currentMonth: string;
  /**
   * Win-rate trend basis: the last 90 days against the 90 before those.
   *
   * Both windows key off `closed_at`, which the deal PATCH route writes on every
   * terminal transition — so a deal closed by a direct SQL edit, or before that
   * logic existed, has a NULL and is invisible here. A "win rate is down"
   * sentence built on this can be an artefact of missing timestamps, which is
   * why the copy module states both windows rather than a bare delta.
   */
  closeWindows: { recent: CloseWindow; prior: CloseWindow };
  expectedClose: ExpectedCloseHealth;
}

const stageLabels = Object.fromEntries(DEAL_STAGES.map((s) => [s.value, s.label]));

/** Current "YYYY-MM" in Europe/London. */
function londonMonthKey(): string {
  // Current year/month in Europe/London — the SQL buckets months in London, so a
  // UTC scaffold would miss the current month during the BST boundary hour and
  // drop those deals from the chart.
  const parts = new Intl.DateTimeFormat(appLocale(), { timeZone: appTimeZone(), year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === "year")!.value);
  const mo = Number(parts.find((p) => p.type === "month")!.value); // 1-12
  return `${y}-${String(mo).padStart(2, "0")}`;
}

function lastSixMonths(): string[] {
  const [y, mo] = londonMonthKey().split("-").map(Number);
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(y, mo - 1 - i, 1)); // UTC math is calendar-correct for year rollover
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

export async function getSalesAnalytics(): Promise<SalesAnalytics> {
  const c = getClient();

  const [byStage, closeStats, lossRows, createdRows, closedRows, ownerRows, closeWinRows, expectedRows] =
    await Promise.all([
      c.query(
        `select stage, count(*)::int as n, coalesce(sum(coalesce(value, 0)::numeric), 0)::text as total_value
       from deals
       group by stage`,
      ),
      c.query(
        `select avg(extract(epoch from (closed_at - created_at)) / 86400)::float8 as avg_days
       from deals
       where stage = 'converted' and closed_at is not null and closed_at >= created_at`,
      ),
      c.query(
        `select coalesce(nullif(trim(reason_lost), ''), $1) as reason, count(*)::int as n
       from deals
       where stage = 'lost'
       group by 1
       order by n desc, reason asc`,
        [NO_REASON_RECORDED],
      ),
      c.query(
        `select to_char(date_trunc('month', created_at AT TIME ZONE 'Europe/London'), 'YYYY-MM') as month, count(*)::int as n
       from deals
       where created_at >= (date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '5 months') AT TIME ZONE 'Europe/London'
       group by 1`,
      ),
      c.query(
        `select to_char(date_trunc('month', closed_at AT TIME ZONE 'Europe/London'), 'YYYY-MM') as month, count(*)::int as n
       from deals
       where closed_at is not null and closed_at >= (date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '5 months') AT TIME ZONE 'Europe/London'
       group by 1`,
      ),
      c.query(
        `select d.owner_id as owner_id, coalesce(u.name, u.email) as owner_name, d.stage,
              count(*)::int as n,
              coalesce(sum(coalesce(d.value, 0)::numeric), 0)::text as total_value,
              count(*) filter (where d.stage = 'converted' and d.closed_at >= now() - interval '90 days')::int as won_90,
              coalesce(sum(coalesce(d.value, 0)::numeric)
                filter (where d.stage = 'converted' and d.closed_at >= now() - interval '90 days'), 0)::text as won_value_90
       from deals d
       left join users u on u.id = d.owner_id
       group by d.owner_id, u.name, u.email, d.stage`,
      ),
      // Win-rate trend basis. Two adjacent 90-day windows rather than one
      // "vs last period" number, because a RATE's delta is ambiguous between
      // percentage points and a relative change — the copy module prints both
      // windows instead of asking the reader to guess which it meant.
      c.query(
        `select
           count(*) filter (where stage = 'converted' and closed_at >= now() - interval '90 days')::int as won_recent,
           count(*) filter (where stage = 'lost'      and closed_at >= now() - interval '90 days')::int as lost_recent,
           count(*) filter (where stage = 'converted' and closed_at >= now() - interval '180 days'
                              and closed_at < now() - interval '90 days')::int as won_prior,
           count(*) filter (where stage = 'lost'      and closed_at >= now() - interval '180 days'
                              and closed_at < now() - interval '90 days')::int as lost_prior
         from deals
         where closed_at is not null`,
      ),
      // Is the open book dated, and have those dates passed? Compared as London
      // CALENDAR DAYS: a deal expected to close today is not overdue at 00:30.
      c.query(
        `select
           count(*) filter (
             where expected_close_at is not null
               and (expected_close_at AT TIME ZONE 'Europe/London')::date < (now() AT TIME ZONE 'Europe/London')::date
           )::int as overdue,
           count(*) filter (where expected_close_at is null)::int as missing
         from deals
         where stage not in ('converted', 'lost')`,
      ),
    ]);

  // Totals + funnel from the per-stage rollup.
  const stageMap = new Map<string, { n: number; value: number }>();
  for (const r of byStage.rows as { stage: string; n: number; total_value: string }[]) {
    stageMap.set(r.stage, { n: r.n, value: Number(r.total_value) || 0 });
  }

  let totalDeals = 0;
  let openCount = 0;
  let openValue = 0;
  let weightedForecast = 0;
  for (const [stage, s] of stageMap) {
    totalDeals += s.n;
    if (!isDealTerminal(stage)) {
      openCount += s.n;
      openValue += s.value;
      weightedForecast += s.value * (STAGE_WIN_PROBABILITY[stage] ?? 0);
    }
  }
  const wonCount = stageMap.get("converted")?.n ?? 0;
  const lostCount = stageMap.get("lost")?.n ?? 0;
  const closedTotal = wonCount + lostCount;

  const avgDaysRaw = (closeStats.rows[0] as { avg_days: number | string | null } | undefined)?.avg_days;
  const avgDaysToClose = avgDaysRaw == null ? null : Number(avgDaysRaw);

  const funnel: StageFunnelRow[] = DEAL_STAGE_VALUES.filter((s) => s !== "lost").map((stage) => ({
    stage,
    label: stageLabels[stage] ?? stage,
    count: stageMap.get(stage)?.n ?? 0,
  }));

  // `reason_lost` is free text typed into an optional input, so "No response",
  // "no response" and "No Response" arrive as three rows. Merge them before any
  // caller ranks them — three bars for one reason is an artefact, not a finding.
  const lossReasons: LossReasonRow[] = mergeLossReasons(
    (lossRows.rows as { reason: string; n: number }[]).map((r) => ({ reason: r.reason, count: r.n })),
  );

  // Created vs closed per calendar month, scaffolded so all 6 months appear.
  const createdBy = new Map((createdRows.rows as { month: string; n: number }[]).map((r) => [r.month, r.n]));
  const closedBy = new Map((closedRows.rows as { month: string; n: number }[]).map((r) => [r.month, r.n]));
  const monthly: MonthlyFlowRow[] = lastSixMonths().map((month) => ({
    month,
    created: createdBy.get(month) ?? 0,
    closed: closedBy.get(month) ?? 0,
  }));

  // Per-owner rollup (rows arrive per owner × stage; aggregate in JS so the
  // stage win-probability map stays in one place).
  const owners = new Map<string, OwnerPerformanceRow>();
  for (const r of ownerRows.rows as {
    owner_id: number | null;
    owner_name: string | null;
    stage: string;
    n: number;
    total_value: string;
    won_90: number;
    won_value_90: string;
  }[]) {
    const key = r.owner_id == null ? "unassigned" : String(r.owner_id);
    let o = owners.get(key);
    if (!o) {
      o = {
        ownerId: r.owner_id,
        ownerName: r.owner_id == null ? "Unassigned" : (r.owner_name ?? `User #${r.owner_id}`),
        openCount: 0,
        openValue: 0,
        weightedValue: 0,
        wonLast90Count: 0,
        wonLast90Value: 0,
      };
      owners.set(key, o);
    }
    const value = Number(r.total_value) || 0;
    if (!isDealTerminal(r.stage)) {
      o.openCount += r.n;
      o.openValue += value;
      o.weightedValue += value * (STAGE_WIN_PROBABILITY[r.stage] ?? 0);
    }
    o.wonLast90Count += r.won_90;
    o.wonLast90Value += Number(r.won_value_90) || 0;
  }
  const ownerList = [...owners.values()].sort(
    (a, b) => b.weightedValue - a.weightedValue || b.openValue - a.openValue || a.ownerName.localeCompare(b.ownerName),
  );

  const win = (closeWinRows.rows[0] ?? {}) as Partial<
    Record<"won_recent" | "lost_recent" | "won_prior" | "lost_prior", number>
  >;
  const exp = (expectedRows.rows[0] ?? {}) as Partial<Record<"overdue" | "missing", number>>;

  return {
    totals: {
      totalDeals,
      openCount,
      wonCount,
      lostCount,
      winRate: closedTotal > 0 ? wonCount / closedTotal : null,
      openValue,
      weightedForecast,
      avgDaysToClose,
    },
    funnel,
    lossReasons,
    monthly,
    owners: ownerList,
    currentMonth: londonMonthKey(),
    closeWindows: {
      recent: { won: win.won_recent ?? 0, lost: win.lost_recent ?? 0 },
      prior: { won: win.won_prior ?? 0, lost: win.lost_prior ?? 0 },
    },
    expectedClose: { overdue: exp.overdue ?? 0, missing: exp.missing ?? 0 },
  };
}
