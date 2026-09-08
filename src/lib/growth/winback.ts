/** Lapsed high-value customers for AI win-back (research: reactivation).
 * Each carries a 0–100 reactivation score (§23) estimating win-back likelihood
 * from how far past their usual cadence they are, prior loyalty and stage. */
import { getClient } from "@/db";

export interface LapsedCustomer {
  customerKey: string;
  name: string;
  lifecycleStage: string | null;
  rfmSegment: string | null;
  totalSpent: string | null;
  lastOrderAt: string | Date | null;
  recencyDays: number | null;
  reactivationScore: number; // 0–100 estimated win-back likelihood
}

interface LapsedRow {
  customerKey: string;
  name: string;
  lifecycleStage: string | null;
  rfmSegment: string | null;
  totalSpent: string | null;
  lastOrderAt: string | Date | null;
  recencyDays: number | null;
  medianIntervalDays: number | string | null;
  paidOrdersCount: number | null;
}

/** Estimate win-back likelihood (0–100): customers only modestly past their
 * usual reorder gap and with a long buying history are the most recoverable;
 * the further past their cadence, the lower the score. */
export function reactivationScore(c: {
  recencyDays: number | null;
  medianIntervalDays: number | string | null;
  paidOrdersCount: number | null;
  lifecycleStage: string | null;
}): number {
  const recency = Number(c.recencyDays) || 0;
  const median = Number(c.medianIntervalDays) || 0;
  const orders = Number(c.paidOrdersCount) || 0;
  let score: number;
  if (median > 0) {
    const overdueRatio = recency / median; // 1 = just due, higher = more overdue
    score = 100 - Math.max(0, overdueRatio - 1) * 18; // decays as they get more overdue
  } else {
    score = 100 - (recency / 365) * 80; // no cadence — fall back to absolute recency
  }
  score += Math.min(20, orders * 2); // loyalty: more past orders → stickier
  if (c.lifecycleStage === "At-Risk") score += 10; // not yet churned → more recoverable
  return Math.round(Math.max(0, Math.min(100, score)));
}

/** How wide a candidate pool to score before taking the top `limit`. Ordered by
 * recency (most recently lapsed first), which is what reactivation likelihood is
 * mostly driven by — so the top `limit` shown are genuinely the highest-scoring,
 * not just the biggest historical spenders. */
const CANDIDATE_POOL = 2000;

export async function listLapsed(limit = 60): Promise<{ rows: LapsedCustomer[]; total: number }> {
  const client = getClient();
  const [candidates, counted] = await Promise.all([
    client.query(
      `select customer_key as "customerKey",
              coalesce(nullif(trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')), ''), email) as name,
              lifecycle_stage as "lifecycleStage", rfm_segment as "rfmSegment",
              total_spent as "totalSpent", last_order_at as "lastOrderAt", recency_days as "recencyDays",
              median_interpurchase_days as "medianIntervalDays", paid_orders_count as "paidOrdersCount"
         from customer_metrics
        where lifecycle_stage in ('Churned', 'At-Risk') and coalesce(total_spent, 0) > 0
        order by recency_days asc nulls last, customer_key asc
        limit $1`,
      [CANDIDATE_POOL],
    ),
    client.query(
      `select count(*)::int as total from customer_metrics
        where lifecycle_stage in ('Churned', 'At-Risk') and coalesce(total_spent, 0) > 0`,
    ),
  ]);

  const scored = (candidates.rows as unknown as LapsedRow[])
    .map((r) => ({
      customerKey: r.customerKey,
      name: r.name,
      lifecycleStage: r.lifecycleStage,
      rfmSegment: r.rfmSegment,
      totalSpent: r.totalSpent,
      lastOrderAt: r.lastOrderAt,
      recencyDays: r.recencyDays,
      reactivationScore: reactivationScore(r),
    }))
    // Most recoverable first; lifetime spend breaks ties; customer_key is the
    // final deterministic tiebreak (matching the SQL `customer_key asc` above) so
    // both the pool cut and the display order are stable across runs (audit A9).
    .sort(
      (a, b) =>
        b.reactivationScore - a.reactivationScore ||
        (Number(b.totalSpent) || 0) - (Number(a.totalSpent) || 0) ||
        (a.customerKey < b.customerKey ? -1 : a.customerKey > b.customerKey ? 1 : 0),
    );

  return { rows: scored.slice(0, limit), total: (counted.rows[0] as { total: number })?.total ?? scored.length };
}
