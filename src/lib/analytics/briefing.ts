/**
 * Briefing query layer — the "Needs you today" queues on the redesigned home
 * page (Turn 1a).
 *
 * The section is ranked by VALUE AT STAKE, not by count, which is the whole
 * point of it: seven VIP accounts worth £31k outrank twenty-three reorders
 * worth £12k, and a queue sorted by size would put them the other way round.
 * `riskHealth()` in pulse.ts already returns the counts, but only the counts —
 * so the money is computed here rather than by widening that function, whose
 * three existing callers do not want the extra work.
 *
 * Raw SQL via getClient() for the aggregation (ADR 0024), same as pulse.ts.
 * Money columns are numeric(14,4) and come back as strings, so every total is
 * cast in SQL and coerced once on the way out.
 */
import { getClient } from "@/db";
import { cached, windowKey } from "@/lib/cache";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { PULSE_TTL, type PulseWindow } from "@/lib/analytics/pulse";
import { isRecomputeRunning } from "@/lib/analytics/recompute";

export interface AtRiskQueue {
  count: number;
  /** Historical spend of the accounts in the queue — what is at stake. */
  stake: number;
  /** The account that has been silent longest, to make the queue concrete. */
  topName: string | null;
  topSilentDays: number | null;
}

export interface ReorderQueue {
  count: number;
  stake: number;
  overdue: number;
  dueSoon: number;
  /** Median of the customers' own cycles — null when too few have one. */
  medianCycleDays: number | null;
}

export interface TaskQueue {
  open: number;
  doneToday: number;
  /** Open + completed today, i.e. the denominator of "4 of 11 done". */
  total: number;
  overdue: number;
  dueToday: number;
  nextTitle: string | null;
  nextWho: string | null;
}

export interface Briefing {
  atRisk: AtRiskQueue;
  reorder: ReorderQueue;
  tasks: TaskQueue;
}

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n : 0;
};
const orNull = (v: unknown): number | null => {
  if (v == null) return null;
  const n = num(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Everything "Needs you today" needs, for one user.
 *
 * `userId` scopes only the task counts — the risk and reorder queues are
 * store-wide, and deliberately so: they are the store's problem, not one rep's.
 * That is also why the cache key carries the user id.
 */
export async function briefingQueues(userId: number): Promise<Briefing> {
  // Mid-recompute, customer_metrics is transiently near-empty; compute fresh but
  // do not cache a zeroed snapshot for the TTL (same shield as riskHealth()).
  if (await isRecomputeRunning()) return briefingUncached(userId);
  return cached(`pulse:briefing:${userId}`, PULSE_TTL, () => briefingUncached(userId));
}

async function briefingUncached(userId: number): Promise<Briefing> {
  const c = getClient();

  const [risk, reorder, task, next] = await Promise.all([
    // At-risk VIPs: the lifecycle/band pair riskHealth() counts, plus the money
    // and the longest-silent account behind it.
    c.query<{ n: string; stake: string; name: string | null; company: string | null; days: string | null }>(
      `SELECT count(*)::int                                AS n,
              coalesce(sum(m.total_spent), 0)::numeric     AS stake,
              max(cc.name)     FILTER (WHERE rn = 1)       AS name,
              max(cc.company)  FILTER (WHERE rn = 1)       AS company,
              max(m.recency_days) FILTER (WHERE rn = 1)    AS days
         FROM (
           SELECT *, row_number() OVER (ORDER BY recency_days DESC NULLS LAST) AS rn
             FROM customer_metrics
            WHERE lifecycle_stage = 'At-Risk' AND frequency_band ILIKE '%vip%'
         ) m
         LEFT JOIN customer_contact cc ON cc.customer_key = m.customer_key`,
      [],
    ),
    // Reorder queue: overdue + due_soon, their spend, and the median of their
    // own cycles (percentile_cont over the customers actually in the queue).
    c.query<{ n: string; stake: string; overdue: string; due_soon: string; median: string | null }>(
      `SELECT count(*)::int                                                    AS n,
              coalesce(sum(total_spent), 0)::numeric                           AS stake,
              count(*) FILTER (WHERE reorder_status = 'overdue')::int          AS overdue,
              count(*) FILTER (WHERE reorder_status = 'due_soon')::int         AS due_soon,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY median_interpurchase_days)
                FILTER (WHERE median_interpurchase_days IS NOT NULL)           AS median
         FROM customer_metrics
        WHERE reorder_status IN ('overdue', 'due_soon')`,
      [],
    ),
    // Task counts for this user. "done" is today's completions, so the ratio
    // reads as progress through today rather than through all history.
    c.query<{ open: string; done_today: string; overdue: string; due_today: string }>(
      `SELECT count(*) FILTER (WHERE status = 'open')::int                                  AS open,
              count(*) FILTER (WHERE status = 'done'
                               AND completed_at >= date_trunc('day', now()))::int           AS done_today,
              count(*) FILTER (WHERE status = 'open' AND due_at < now())::int               AS overdue,
              count(*) FILTER (WHERE status = 'open'
                               AND due_at >= now()
                               AND due_at < date_trunc('day', now()) + interval '1 day')::int AS due_today
         FROM tasks
        WHERE assigned_user_id = $1`,
      [userId],
    ),
    // The single next thing to do: most overdue first, then soonest due. `score`
    // (money at risk) breaks ties, so an equally-late task about a bigger
    // account wins.
    c.query<{ title: string; name: string | null; company: string | null }>(
      `SELECT t.title, cc.name, cc.company
         FROM tasks t
         LEFT JOIN customer_contact cc ON cc.customer_key = t.customer_key
        WHERE t.assigned_user_id = $1 AND t.status = 'open'
        ORDER BY (t.due_at IS NULL), t.due_at ASC, t.score DESC NULLS LAST
        LIMIT 1`,
      [userId],
    ),
  ]);

  const r = risk.rows[0];
  const o = reorder.rows[0];
  const t = task.rows[0];
  const n = next.rows[0];

  const open = num(t?.open);
  const doneToday = num(t?.done_today);

  return {
    atRisk: {
      count: num(r?.n),
      stake: num(r?.stake),
      // The clinic name is the useful handle; fall back to the person.
      topName: r?.company || r?.name || null,
      topSilentDays: orNull(r?.days),
    },
    reorder: {
      count: num(o?.n),
      stake: num(o?.stake),
      overdue: num(o?.overdue),
      dueSoon: num(o?.due_soon),
      medianCycleDays: o?.median == null ? null : Math.round(num(o.median)),
    },
    tasks: {
      open,
      doneToday,
      total: open + doneToday,
      overdue: num(t?.overdue),
      dueToday: num(t?.due_today),
      nextTitle: n?.title ?? null,
      nextWho: n?.company || n?.name || null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* New customers — the fourth stat on the Briefing strip               */
/* ------------------------------------------------------------------ */

/**
 * Customers whose FIRST paid order falls in the window, against the window
 * before it.
 *
 * It lives here rather than in `pulseKpis` on purpose: that function has four
 * other consumers — the insights page, the AI playbook context and its own
 * test — and appending a fourth entry would silently change what each of them
 * renders and narrates. This is additive instead.
 *
 * "New" is relative to the whole order history, not to the window, so the CTE
 * has to find each customer's true first order before the window filter is
 * applied. That is the expensive half, and why the result is cached.
 */
export async function newCustomersKpi(
  win: PulseWindow,
): Promise<{ current: number; prior: number; spark: number[] }> {
  return cached(`pulse:newcust:${windowKey(win.from, win.to)}`, PULSE_TTL, async () => {
    const c = getClient();
    const from = win.from.toISOString();
    const to = win.to.toISOString();
    const priorFrom = new Date(win.from.getTime() - (win.to.getTime() - win.from.getTime())).toISOString();

    const [totals, weekly] = await Promise.all([
      c.query<{ cur: string; prior: string }>(
        `WITH firsts AS (
           SELECT email_normalized, min(date_created) AS first_at
             FROM woo_orders
            WHERE status = ANY($1) AND email_normalized IS NOT NULL
            GROUP BY email_normalized
         )
         SELECT count(*) FILTER (WHERE first_at >= $2 AND first_at < $3)::int AS cur,
                count(*) FILTER (WHERE first_at >= $4 AND first_at < $2)::int AS prior
           FROM firsts`,
        [cfg.paidStatuses, from, to, priorFrom],
      ),
      c.query<{ n: string }>(
        `WITH firsts AS (
           SELECT email_normalized, min(date_created) AS first_at
             FROM woo_orders
            WHERE status = ANY($1) AND email_normalized IS NOT NULL
            GROUP BY email_normalized
         )
         SELECT count(*)::int AS n
           FROM firsts
          WHERE first_at >= $2 AND first_at < $3
          GROUP BY date_trunc('week', first_at AT TIME ZONE 'Europe/London')
          ORDER BY date_trunc('week', first_at AT TIME ZONE 'Europe/London')`,
        [cfg.paidStatuses, from, to],
      ),
    ]);

    return {
      current: num(totals.rows[0]?.cur),
      prior: num(totals.rows[0]?.prior),
      spark: weekly.rows.map((r) => num(r.n)),
    };
  });
}
