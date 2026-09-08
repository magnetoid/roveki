import { getClient } from "@/db";

/**
 * Store-wide customer + predictive rollup for the Kaisha Insights page. Read-only
 * over the recompute-built `customer_metrics` table. These are lifetime/derived
 * states (RFM band, lifecycle, predicted CLV/churn) — NOT windowed — so they don't
 * take a date range; the windowed KPIs on the page come from `pulseKpis`.
 */
export interface InsightsSummary {
  customers: number;
  vip: number;
  active: number;
  atRisk: number;
  lapsed: number;
  reorderOverdue: number;
  reorderDueSoon: number;
  /** Mean churn risk (0 = loyal … 100 = likely to lapse) over scored customers, or null if none. */
  avgChurnRisk: number | null;
  /** Sum of the forecast 12-month value (ex-VAT). */
  totalPredictedClv: number;
  /** Sum of spend to date (ex-VAT), matching customer-level spend elsewhere. */
  totalSpend: number;
}

export async function getInsightsSummary(): Promise<InsightsSummary> {
  const { rows } = await getClient().query(
    `SELECT
       count(*)::int AS customers,
       count(*) FILTER (WHERE frequency_band ILIKE '%vip%')::int AS vip,
       count(*) FILTER (WHERE lifecycle_stage='Active')::int AS active,
       count(*) FILTER (WHERE lifecycle_stage='At-Risk')::int AS at_risk,
       count(*) FILTER (WHERE lifecycle_stage='Lapsed')::int AS lapsed,
       count(*) FILTER (WHERE reorder_status='overdue')::int AS reorder_overdue,
       count(*) FILTER (WHERE reorder_status='due_soon')::int AS reorder_due_soon,
       avg(churn_risk)::float8 AS avg_churn,
       coalesce(sum(predicted_clv),0)::float8 AS total_pclv,
       coalesce(sum(total_spent),0)::float8 AS total_spend
     FROM customer_metrics`,
    [],
  );
  const r = (rows[0] ?? {}) as Record<string, number | null>;
  return {
    customers: Number(r.customers ?? 0),
    vip: Number(r.vip ?? 0),
    active: Number(r.active ?? 0),
    atRisk: Number(r.at_risk ?? 0),
    lapsed: Number(r.lapsed ?? 0),
    reorderOverdue: Number(r.reorder_overdue ?? 0),
    reorderDueSoon: Number(r.reorder_due_soon ?? 0),
    avgChurnRisk: r.avg_churn == null ? null : Math.round(Number(r.avg_churn)),
    totalPredictedClv: Number(r.total_pclv ?? 0),
    totalSpend: Number(r.total_spend ?? 0),
  };
}
