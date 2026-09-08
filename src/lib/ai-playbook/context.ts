/** Page-context registry for the Kaisha Playbook. Each page context knows how to
 * gather the current numbers relevant to a route and the "focus" that steers the
 * model. `resolvePageContext(path)` maps the current pathname to one of these,
 * falling back to a store-wide overview. All queries are read-only rollups. */
import { getClient } from "@/db";
import { pulseKpis, riskHealth } from "@/lib/analytics/pulse";
import { getSalesAnalytics } from "@/lib/crm/deal-analytics";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency } from "@/lib/format";
import type { NavSection } from "@/lib/roles";
import type { PlaybookChip } from "./types";

export interface PageContextResult {
  /** Numbers handed to the model. */
  data: Record<string, unknown>;
  /** A few headline numbers surfaced in the drawer. */
  chips: PlaybookChip[];
}

export interface PageContextDef {
  key: string;
  label: string;
  /** The angle handed to the model so answers stay relevant to the page. */
  focus: string;
  /** Does this def handle the given pathname? */
  match: (path: string) => boolean;
  /** Nav section a caller must be able to see to read this context. The drawer
   * surfaces the same rollups as the page, so it has to honour the SAME gate the
   * page does — otherwise e.g. the commerce-blind `crm` role could read store
   * revenue through the overview context. Enforced in /api/playbook. */
  section: NavSection;
  /** Plugin that must be enabled for this context (matches the page's own gate). */
  plugin?: string;
  gather: () => Promise<PageContextResult>;
}

const money = (v: number, currency: string) => formatCurrency(v, currency);
const pct = (cur: number, prior: number): string => {
  if (!prior) return cur ? "new" : "0%";
  const d = ((cur - prior) / prior) * 100;
  return `${d >= 0 ? "+" : ""}${Math.round(d)}%`;
};

/** Store-wide customer rollup used by several contexts. */
async function customerBreakdown() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE frequency_band ILIKE '%vip%')::int AS vip,
       count(*) FILTER (WHERE lifecycle_stage='New')::int AS new_customers,
       count(*) FILTER (WHERE lifecycle_stage='Active')::int AS active,
       count(*) FILTER (WHERE lifecycle_stage='At-Risk')::int AS at_risk,
       count(*) FILTER (WHERE lifecycle_stage='Lapsed')::int AS lapsed,
       count(*) FILTER (WHERE lifecycle_stage='Churned')::int AS churned,
       count(*) FILTER (WHERE reorder_status='overdue')::int AS reorder_overdue,
       count(*) FILTER (WHERE reorder_status='due_soon')::int AS reorder_due_soon
       FROM customer_metrics`,
    [],
  );
  return rows[0] as Record<string, number>;
}

/** Last-90-days revenue/orders/AOV with prior-period deltas. */
async function salesSnapshot() {
  const to = new Date();
  const from = new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
  const kpis = await pulseKpis({ from, to });
  const byKey = Object.fromEntries(kpis.map((k) => [k.key, k]));
  return {
    period: "last 90 days",
    revenue: byKey.revenue ?? null,
    orders: byKey.orders ?? null,
    aov: byKey.aov ?? null,
  };
}

async function growthGather(): Promise<PageContextResult> {
  const [currency, sales, cust, risk] = await Promise.all([
    storeCurrency(),
    salesSnapshot(),
    customerBreakdown(),
    riskHealth(),
  ]);
  const rev = sales.revenue;
  const ord = sales.orders;
  const aov = sales.aov;
  const data = {
    period: sales.period,
    revenue_inc_vat: rev ? { current: Math.round(rev.current), prior: Math.round(rev.prior), change: pct(rev.current, rev.prior) } : null,
    orders: ord ? { current: ord.current, prior: ord.prior, change: pct(ord.current, ord.prior) } : null,
    avg_order_value_inc_vat: aov ? { current: Math.round(aov.current), prior: Math.round(aov.prior), change: pct(aov.current, aov.prior) } : null,
    customers: {
      total: cust.total,
      vip: cust.vip,
      new: cust.new_customers,
      active: cust.active,
      at_risk: cust.at_risk,
      lapsed: cust.lapsed,
    },
    reorders_overdue: cust.reorder_overdue,
    reorders_due_soon: cust.reorder_due_soon,
    at_risk_vips: risk.atRiskVip,
  };
  const chips: PlaybookChip[] = [];
  if (rev) chips.push({ label: "Revenue (90d)", value: `${money(rev.current, currency)} · ${pct(rev.current, rev.prior)}` });
  if (ord) chips.push({ label: "Orders (90d)", value: `${ord.current} · ${pct(ord.current, ord.prior)}` });
  chips.push({ label: "VIPs", value: String(cust.vip) });
  chips.push({ label: "Lapsed", value: String(cust.lapsed) });
  return { data, chips };
}

async function contactsGather(): Promise<PageContextResult> {
  const [currency, cust, risk, sales] = await Promise.all([
    storeCurrency(),
    customerBreakdown(),
    riskHealth(),
    salesSnapshot(),
  ]);
  void currency;
  const data = {
    customers: {
      total: cust.total,
      vip: cust.vip,
      new: cust.new_customers,
      active: cust.active,
      at_risk: cust.at_risk,
      lapsed: cust.lapsed,
      churned: cust.churned,
    },
    reorders_overdue: cust.reorder_overdue,
    reorders_due_soon: cust.reorder_due_soon,
    at_risk_vips: risk.atRiskVip,
    aov_inc_vat: sales.aov ? Math.round(sales.aov.current) : null,
  };
  const chips: PlaybookChip[] = [
    { label: "At-risk", value: String(cust.at_risk) },
    { label: "At-risk VIPs", value: String(risk.atRiskVip) },
    { label: "Reorders overdue", value: String(cust.reorder_overdue) },
    { label: "Due soon", value: String(cust.reorder_due_soon) },
  ];
  return { data, chips };
}

async function pipelineGather(): Promise<PageContextResult> {
  const [currency, sa] = await Promise.all([storeCurrency(), getSalesAnalytics()]);
  const t = sa.totals;
  const data = {
    deals: {
      open: t.openCount,
      won: t.wonCount,
      lost: t.lostCount,
      win_rate: t.winRate != null ? `${Math.round(t.winRate * 100)}%` : null,
      open_value_ex_vat: Math.round(t.openValue),
      weighted_forecast_ex_vat: Math.round(t.weightedForecast),
      avg_days_to_close: t.avgDaysToClose != null ? Math.round(t.avgDaysToClose) : null,
    },
    funnel: sa.funnel.map((f) => ({ stage: f.label, count: f.count })),
    top_loss_reasons: sa.lossReasons.slice(0, 3).map((l) => ({ reason: l.reason, count: l.count })),
  };
  const chips: PlaybookChip[] = [
    { label: "Open deals", value: String(t.openCount) },
    { label: "Open value", value: money(t.openValue, currency) },
    { label: "Weighted", value: money(t.weightedForecast, currency) },
    { label: "Win rate", value: t.winRate != null ? `${Math.round(t.winRate * 100)}%` : "—" },
  ];
  return { data, chips };
}

async function marketingGather(): Promise<PageContextResult> {
  const c = getClient();
  const [cust, sales, counts] = await Promise.all([
    customerBreakdown(),
    salesSnapshot(),
    c.query(
      `SELECT
         (SELECT count(*)::int FROM segments) AS segments,
         (SELECT count(*)::int FROM customer_metrics WHERE lifecycle_stage='Lapsed') AS lapsed,
         (SELECT count(*)::int FROM customer_metrics WHERE reorder_status IN ('overdue','due_soon')) AS reorder_ready`,
      [],
    ),
  ]);
  const k = counts.rows[0] as Record<string, number>;
  const data = {
    audience: {
      total: cust.total,
      vip: cust.vip,
      new: cust.new_customers,
      at_risk: cust.at_risk,
      lapsed: cust.lapsed,
    },
    segments_defined: k.segments,
    reorder_ready_contacts: k.reorder_ready,
    avg_order_value_inc_vat: sales.aov ? Math.round(sales.aov.current) : null,
  };
  const chips: PlaybookChip[] = [
    { label: "Segments", value: String(k.segments) },
    { label: "Lapsed", value: String(cust.lapsed) },
    { label: "Reorder-ready", value: String(k.reorder_ready) },
    { label: "VIPs", value: String(cust.vip) },
  ];
  return { data, chips };
}

/** Registry — first match wins; order matters (specific before generic). */
const PAGE_CONTEXTS: PageContextDef[] = [
  {
    key: "pipeline",
    label: "Pipeline & sales",
    focus:
      "Sales pipeline execution: progressing open deals, chasing stuck/ageing opportunities, prioritising by weighted forecast, cutting time-to-close, and addressing the top loss reasons.",
    match: (p) => p.startsWith("/pipeline") || p.startsWith("/deals"),
    section: "crm",
    plugin: "deals",
    gather: pipelineGather,
  },
  {
    key: "contacts",
    label: "Contacts & retention",
    focus:
      "Retention and account health: at-risk accounts and VIPs, overdue/due-soon reorders, lifecycle transitions, and which specific accounts a salesperson should call this week.",
    match: (p) => p.startsWith("/contacts") || p.startsWith("/companies") || p.startsWith("/customers"),
    section: "crm",
    gather: contactsGather,
  },
  {
    key: "marketing",
    label: "Marketing",
    focus:
      "Marketing activation: which segments to build and message, channel mix (email/SMS/WhatsApp — consent-first), campaign and automation ideas, and offers to run given the current audience.",
    match: (p) => p.startsWith("/campaigns") || p.startsWith("/segments") || p.startsWith("/automation") || p.startsWith("/marketing"),
    section: "marketing",
    gather: marketingGather,
  },
];

const OVERVIEW: PageContextDef = {
  key: "overview",
  label: "Growth overview",
  focus:
    "Overall growth: raising revenue and order volume, reactivating lapsed accounts, lifting average order value, cross-sell/upsell, and winning back at-risk VIPs — from the current store numbers.",
  match: () => true,
  // Store revenue/orders/AOV — the same gate the analytics surfaces carry.
  section: "analytics",
  gather: growthGather,
};

/** Resolve the pathname to a page context (never null — falls back to overview). */
export function resolvePageContext(path: string): PageContextDef {
  return PAGE_CONTEXTS.find((d) => d.match(path)) ?? OVERVIEW;
}
