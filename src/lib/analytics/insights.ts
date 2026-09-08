/** Extra aggregations for the analytics Dashboard page (cross-CRM stats). */
import { and, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { wooOrders, deals } from "@/db/schema";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { DEAL_STAGES, DEAL_TERMINAL } from "@/lib/crm/constants";
import { cached } from "@/lib/cache";

export interface MonthlyRevenue {
  month: string; // YYYY-MM
  revenue: number;
  orders: number;
}

/** Paid-order revenue (gross, inc-VAT order totals) by month, last N months.
 * Months are bucketed in Europe/London (the store's timezone), not UTC, so a
 * late-evening UTC order near a month boundary isn't misattributed during BST. */
export async function monthlyRevenue(months = 12): Promise<MonthlyRevenue[]> {
  // Paid-order revenue by month — only shifts on a Woo sync (busts "analytics").
  return cached(`analytics:monthlyRevenue:${months}`, 300, () => monthlyRevenueUncached(months));
}

async function monthlyRevenueUncached(months: number): Promise<MonthlyRevenue[]> {
  const db = await getDb();
  const rows = await db
    .select({
      month: sql<string>`to_char(date_trunc('month', ${wooOrders.dateCreated} AT TIME ZONE 'Europe/London'), 'YYYY-MM')`,
      revenue: sql<number>`coalesce(sum(${wooOrders.total}::numeric), 0)::float8`,
      orders: sql<number>`count(*)::int`,
    })
    .from(wooOrders)
    .where(
      and(
        isNotNull(wooOrders.dateCreated),
        inArray(wooOrders.status, cfg.paidStatuses),
        // Snap the cutoff to the START of the London month N-1 months back — a
        // rolling "now minus N months" instant made the first bucket partial
        // (audit A12). The current month remains month-to-date by design.
        sql`${wooOrders.dateCreated} >= ((date_trunc('month', now() AT TIME ZONE 'Europe/London') - make_interval(months => ${months - 1})) AT TIME ZONE 'Europe/London')`,
      ),
    )
    .groupBy(sql`date_trunc('month', ${wooOrders.dateCreated} AT TIME ZONE 'Europe/London')`)
    .orderBy(sql`date_trunc('month', ${wooOrders.dateCreated} AT TIME ZONE 'Europe/London')`);
  return rows.map((r) => ({ month: r.month, revenue: Number(r.revenue), orders: Number(r.orders) }));
}

export interface StageRow {
  stage: string;
  label: string;
  count: number;
  value: number;
}

/** Open pipeline grouped by stage (count + estimated value). Terminal stages
 * (converted/lost) are excluded — the Deals page's "open pipeline" does the
 * same, and the two surfaces used to disagree (audit A6). */
/* Deliberately NOT cached. It reads `deals`, which staff mutate all day, and no
 * code path busts the "analytics" namespace on a deal write — so any TTL is a
 * window in which someone drags a deal and this funnel does not move. It is also
 * the cheapest query on the analytics page (one GROUP BY over one table, no
 * joins), so there is nothing to win. */
export async function pipelineByStage(): Promise<StageRow[]> {
  const db = await getDb();
  const rows = await db
    .select({
      stage: deals.stage,
      count: sql<number>`count(*)::int`,
      value: sql<number>`coalesce(sum(${deals.value}::numeric), 0)::float8`,
    })
    .from(deals)
    .where(notInArray(deals.stage, [...DEAL_TERMINAL]))
    .groupBy(deals.stage);
  const labels = Object.fromEntries(DEAL_STAGES.map((s) => [s.value, s.label]));
  const order = Object.fromEntries(DEAL_STAGES.map((s, i) => [s.value, i]));
  return rows
    .map((r) => ({ stage: r.stage, label: labels[r.stage] ?? r.stage, count: Number(r.count), value: Number(r.value) }))
    .sort((a, b) => (order[a.stage] ?? 99) - (order[b.stage] ?? 99));
}
