// src/lib/analytics/insights-ai.ts
//
// "What changed & why" store insights. Every figure is computed deterministically
// in SQL here (period vs prior window, top brand movers, KPI anomalies); the LLM
// only NARRATES the pre-computed facts — it never sees raw rows and is told to use
// only the numbers we hand it. Degrades to a templated narrative when AI is off.
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg, netLineTotalSql } from "@/lib/analytics/config";
import { deltaPct } from "@/lib/analytics/chart-utils";
import { detectLatestAnomaly } from "@/lib/analytics/anomaly";
import { PULSE_TTL, type PulseWindow } from "@/lib/analytics/pulse";
import { cached, windowKey } from "@/lib/cache";
import { aiComplete } from "@/lib/crm/ai-summary";
import { isAiConfigured } from "@/lib/settings";
import { brandContext } from "@/lib/brand";
import { formatCurrency, formatNumber, currencySymbol } from "@/lib/format";

const PAID = cfg.paidStatuses;

export interface InsightMetric {
  key: string;
  label: string;
  current: number;
  prior: number;
  deltaPct: number | null;
  money: boolean;
  /** For rates (refund %) we show points, not a value in currency. */
  unit?: "percent";
}
export interface InsightMover {
  name: string;
  current: number;
  prior: number;
  delta: number;
}
export interface InsightAnomaly {
  key: string;
  label: string;
  value: number;
  median: number;
  direction: "high" | "low";
  deviationPct: number | null;
  money: boolean;
}
export interface StoreInsightsData {
  window: { from: string; to: string; days: number };
  metrics: InsightMetric[];
  brandMovers: { up: InsightMover[]; down: InsightMover[] };
  anomalies: InsightAnomaly[];
  hasData: boolean;
}

interface AggRow {
  rev_cur: number; rev_prior: number;
  ord_cur: number; ord_prior: number;
  ref_cur: number; ref_prior: number;
}
interface BrandRow { brand: string; cur: number; prior: number }
interface WeekRow { revenue: number; orders: number }

/** Deterministic period-vs-prior facts. Revenue is inc-VAT gross (Overview basis);
 * brand movers are ex-VAT line-item revenue NET of refunds (matching the analytics
 * brand chart on both counts — they matched on VAT basis but not on refunds). */
export async function computeStoreInsights(win: PulseWindow): Promise<StoreInsightsData> {
  // Cached under the `pulse` namespace so the existing sync/recompute busts
  // already cover it — no new invalidation. This runs four heavy aggregates and
  // sits on the dashboard, /insights and the narrative API, yet was the only one
  // of its nine siblings left uncached.
  return cached(`pulse:insights:${windowKey(win.from, win.to)}`, PULSE_TTL, () => computeStoreInsightsUncached(win));
}

async function computeStoreInsightsUncached(win: PulseWindow): Promise<StoreInsightsData> {
  const c = getClient();
  const from = win.from.toISOString();
  const to = win.to.toISOString();
  const spanMs = win.to.getTime() - win.from.getTime();
  const priorFrom = new Date(win.from.getTime() - spanMs).toISOString();
  const days = Math.max(1, Math.round(spanMs / 86_400_000));

  const [aggR, newR, brandR, weekR] = await Promise.all([
    c.query<AggRow>(
      // Revenue/orders: paid orders CREATED in the window. Refunds: refunds ISSUED
      // in the window (by refunded_at, order-date fallback) INCLUDING fully-refunded
      // orders (status 'refunded', excluded from PAID) — matching the deepdive
      // refunds basis. The per-column FILTERs carry the status test so the refund
      // sum can see 'refunded' rows that a whole-query WHERE status=ANY would hide.
      `SELECT
         coalesce(sum(total::numeric) FILTER (WHERE status = ANY($1) AND date_created >= $2 AND date_created < $3),0)::float8 AS rev_cur,
         coalesce(sum(total::numeric) FILTER (WHERE status = ANY($1) AND date_created >= $4 AND date_created < $2),0)::float8 AS rev_prior,
         count(*) FILTER (WHERE status = ANY($1) AND date_created >= $2 AND date_created < $3)::int AS ord_cur,
         count(*) FILTER (WHERE status = ANY($1) AND date_created >= $4 AND date_created < $2)::int AS ord_prior,
         coalesce(sum(refunded_total::numeric) FILTER (
           WHERE (status = ANY($1) OR status = 'refunded') AND refunded_total IS NOT NULL
             AND coalesce(refunded_at, date_created) >= $2 AND coalesce(refunded_at, date_created) < $3),0)::float8 AS ref_cur,
         coalesce(sum(refunded_total::numeric) FILTER (
           WHERE (status = ANY($1) OR status = 'refunded') AND refunded_total IS NOT NULL
             AND coalesce(refunded_at, date_created) >= $4 AND coalesce(refunded_at, date_created) < $2),0)::float8 AS ref_prior
         FROM woo_orders`,
      [PAID, from, to, priorFrom],
    ),
    c.query<{ cur: number; prior: number }>(
      `WITH firsts AS (
          SELECT email_normalized, min(date_created) AS first_at
            FROM woo_orders WHERE status = ANY($1) AND email_normalized IS NOT NULL GROUP BY 1
       )
       SELECT count(*) FILTER (WHERE first_at >= $2 AND first_at < $3)::int AS cur,
              count(*) FILTER (WHERE first_at >= $4 AND first_at < $2)::int AS prior
         FROM firsts`,
      [PAID, from, to, priorFrom],
    ),
    c.query<BrandRow>(
      // NET of refunds, matching the brand chart the reader has on screen.
      // Summing raw i.total made the movers gross while /analytics -> Brand
      // performance was net, so a brand with heavy returns could be narrated as
      // "grew the most (+£50,000)" beside a chart showing £30,000 — and the
      // refund-heaviest brand is exactly the one most likely to top the list.
      //
      // netLineTotalSql() carries a window function, which Postgres refuses
      // inside an aggregate, so the netting is projected in a CTE and the
      // FILTERed sums run outside it.
      `WITH lines AS (
         SELECT coalesce(nullif(p.brand,''),'—') AS brand, o.date_created,
                ${netLineTotalSql()} AS net
           FROM woo_orders o
           JOIN woo_order_items i ON i.order_id = o.id
           LEFT JOIN woo_products p ON p.id = i.product_id
          WHERE o.status = ANY($1) AND o.date_created >= $4 AND o.date_created < $3
       )
       SELECT brand,
              coalesce(sum(net) FILTER (WHERE date_created >= $2 AND date_created < $3),0)::float8 AS cur,
              coalesce(sum(net) FILTER (WHERE date_created >= $4 AND date_created < $2),0)::float8 AS prior
         FROM lines
        GROUP BY 1`,
      [PAID, from, to, priorFrom],
    ),
    // Trailing complete ISO weeks (up to 14), for window-independent KPI anomaly
    // flags — "this week is unusual vs the last few months".
    c.query<WeekRow>(
      // Dense weekly axis: a bare GROUP BY drops zero-order weeks entirely, so a
      // collapse-to-zero week (the anomaly we most want to catch) would vanish and
      // detectLatestAnomaly would test a stale earlier week. Generate every week
      // and LEFT JOIN the orders so gaps coalesce to 0.
      // Weeks bucketed in Europe/London (matches the trend chart shown beside it;
      // bare date_trunc(...now()) is UTC and drifts up to an hour during BST).
      `SELECT coalesce(o.revenue, 0)::float8 AS revenue, coalesce(o.orders, 0)::int AS orders
         FROM generate_series(
                date_trunc('week', now() AT TIME ZONE 'Europe/London') - interval '14 weeks',
                date_trunc('week', now() AT TIME ZONE 'Europe/London') - interval '1 week',
                interval '1 week'
              ) AS wk(week_start)
         LEFT JOIN (
           SELECT date_trunc('week', date_created AT TIME ZONE 'Europe/London') AS wk,
                  sum(total::numeric) AS revenue, count(*) AS orders
             FROM woo_orders
            WHERE status = ANY($1)
              AND date_created >= (date_trunc('week', now() AT TIME ZONE 'Europe/London') - interval '14 weeks') AT TIME ZONE 'Europe/London'
              AND date_created <  (date_trunc('week', now() AT TIME ZONE 'Europe/London')) AT TIME ZONE 'Europe/London'
            GROUP BY 1
         ) o ON o.wk = wk.week_start
        ORDER BY wk.week_start`,
      [PAID],
    ),
  ]);

  const a = aggR.rows[0] ?? ({} as AggRow);
  const n = newR.rows[0] ?? { cur: 0, prior: 0 };
  const revCur = Number(a.rev_cur) || 0;
  const revPrior = Number(a.rev_prior) || 0;
  const ordCur = Number(a.ord_cur) || 0;
  const ordPrior = Number(a.ord_prior) || 0;
  const aovCur = ordCur ? revCur / ordCur : 0;
  const aovPrior = ordPrior ? revPrior / ordPrior : 0;
  const refRateCur = revCur ? (Number(a.ref_cur) / revCur) * 100 : 0;
  const refRatePrior = revPrior ? (Number(a.ref_prior) / revPrior) * 100 : 0;

  const metrics: InsightMetric[] = [
    { key: "revenue", label: "Revenue", current: revCur, prior: revPrior, deltaPct: deltaPct(revCur, revPrior), money: true },
    { key: "orders", label: "Orders", current: ordCur, prior: ordPrior, deltaPct: deltaPct(ordCur, ordPrior), money: false },
    { key: "aov", label: "Avg order value", current: aovCur, prior: aovPrior, deltaPct: deltaPct(aovCur, aovPrior), money: true },
    { key: "new_customers", label: "New customers", current: Number(n.cur), prior: Number(n.prior), deltaPct: deltaPct(Number(n.cur), Number(n.prior)), money: false },
    { key: "refund_rate", label: "Refund rate", current: refRateCur, prior: refRatePrior, deltaPct: deltaPct(refRateCur, refRatePrior), money: false, unit: "percent" },
  ];

  const movers = brandR.rows
    .map((b) => ({ name: b.brand, current: Number(b.cur), prior: Number(b.prior), delta: Number(b.cur) - Number(b.prior) }))
    // Ignore trivial noise and the unbranded bucket for the "why" story.
    .filter((m) => m.name !== "—" && Math.abs(m.delta) >= 1);
  const up = [...movers].sort((x, y) => y.delta - x.delta).filter((m) => m.delta > 0).slice(0, 3);
  const down = [...movers].sort((x, y) => x.delta - y.delta).filter((m) => m.delta < 0).slice(0, 3);

  // KPI anomalies on the trailing weekly series.
  const weeks = weekR.rows.map((w) => ({ revenue: Number(w.revenue), orders: Number(w.orders) }));
  const revSeries = weeks.map((w) => w.revenue);
  const ordSeries = weeks.map((w) => w.orders);
  const aovSeries = weeks.map((w) => (w.orders ? w.revenue / w.orders : 0));
  const anomalies: InsightAnomaly[] = [];
  const push = (key: string, label: string, series: number[], money: boolean) => {
    const r = detectLatestAnomaly(series);
    if (r?.isAnomaly && r.direction !== "normal") {
      anomalies.push({ key, label, value: r.value, median: r.median, direction: r.direction, deviationPct: r.deviationPct, money });
    }
  };
  push("revenue", "Weekly revenue", revSeries, true);
  push("orders", "Weekly orders", ordSeries, false);
  push("aov", "Weekly AOV", aovSeries, true);

  return {
    window: { from, to, days },
    metrics,
    brandMovers: { up, down },
    anomalies,
    hasData: revCur > 0 || ordCur > 0 || revPrior > 0 || ordPrior > 0,
  };
}

export interface InsightNarrative {
  headline: string;
  body: string;
  watch: string[];
  model: string | null;
  /** True when written by the LLM; false when it's the deterministic fallback. */
  ai: boolean;
}

function pct(n: number | null): string {
  if (n === null) return "n/a";
  const s = n >= 0 ? "+" : "";
  return `${s}${Math.round(n)}%`;
}

/** Deterministic, always-available narrative — also the fallback when AI is off. */
export function fallbackNarrative(data: StoreInsightsData, currency: string): InsightNarrative {
  const money = (v: number) => formatCurrency(v, currency, 0);
  const rev = data.metrics.find((m) => m.key === "revenue")!;
  const dir = (rev.deltaPct ?? 0) >= 0 ? "up" : "down";
  const days = data.window.days;
  const headline =
    rev.deltaPct === null
      ? `${money(rev.current)} revenue over the last ${days} days.`
      : `Revenue is ${dir} ${pct(rev.deltaPct)} on the prior ${days} days — ${money(rev.current)} vs ${money(rev.prior)}.`;

  const bits: string[] = [];
  const ord = data.metrics.find((m) => m.key === "orders")!;
  const aov = data.metrics.find((m) => m.key === "aov")!;
  const suffix = (m: InsightMetric) => (m.deltaPct === null ? "" : ` (${pct(m.deltaPct)})`);
  bits.push(`${formatNumber(ord.current)} orders${suffix(ord)}, average order value ${money(aov.current)}${suffix(aov)}.`);
  if (data.brandMovers.up[0]) bits.push(`${data.brandMovers.up[0].name} grew the most (+${money(data.brandMovers.up[0].delta)}).`);
  if (data.brandMovers.down[0]) bits.push(`${data.brandMovers.down[0].name} fell the most (−${money(Math.abs(data.brandMovers.down[0].delta))}).`);

  const watch: string[] = [];
  for (const an of data.anomalies) {
    const val = an.money ? money(an.value) : formatNumber(an.value);
    const base = an.money ? money(an.median) : formatNumber(an.median);
    watch.push(`${an.label} looks unusually ${an.direction} this week (${val} vs a typical ${base}).`);
  }
  const refund = data.metrics.find((m) => m.key === "refund_rate")!;
  if (refund.current > refund.prior && refund.current >= 2) {
    watch.push(`Refund rate rose to ${refund.current.toFixed(1)}% (from ${refund.prior.toFixed(1)}%) — worth a look.`);
  }

  return { headline, body: bits.join(" "), watch, model: null, ai: false };
}

/**
 * The system prompt, parameterised by the store's actual currency.
 *
 * It used to be a module constant asserting "Revenue and AOV are in GBP … Format
 * money as £" — while `storeCurrency()` defaults to USD and the deterministic
 * fallback narrative right beside it formatted correctly. So a non-GBP store's
 * headline read "£12,450" for $12,450: not a rounding error or a stale figure,
 * but the wrong currency symbol on the one line of this page a person actually
 * reads. Only the LLM path was ever wrong, which is why it survived — the
 * fallback is what gets exercised whenever AI is off.
 */
function systemPrompt(currency: string): string {
  const symbol = currencySymbol(currency);
  return [
  "You are an analytics assistant for Derma Direct, a UK B2B distributor of professional skincare & aesthetics to clinics.",
  "You are given a JSON block of ALREADY-COMPUTED store metrics for a reporting period versus the prior period, plus top brand movers and any flagged weekly anomalies.",
  "Write a short executive read of WHAT changed and, where the movers support it, WHY.",
  "Use ONLY the numbers provided — never invent orders, products, dates or figures. If something isn't in the data, don't claim it.",
  "Attribute causes cautiously: say a change is 'driven mainly by' or 'associated with' a mover, never assert a proven cause.",
  `Revenue and AOV are in ${currency}; revenue is inc-VAT gross; brand movers are ex-VAT. Format money as ${symbol} with no decimals. Use British English.`,
  'Respond with STRICT JSON only: {"headline": string (one punchy sentence), "body": string (2-3 sentences), "watch": string[] (0-3 short "things to look at" items; [] if none)}.',
  ].join(" ");
}

/** LLM narration of the pre-computed facts. Returns the fallback when AI is off
 * or the response can't be parsed — never throws for the caller. */
export async function narrateInsights(data: StoreInsightsData, currency: string): Promise<InsightNarrative> {
  if (!data.hasData) {
    return { headline: "Not enough sales in this period to report on yet.", body: "", watch: [], model: null, ai: false };
  }
  if (!(await isAiConfigured())) return fallbackNarrative(data, currency);

  const facts = {
    period_days: data.window.days,
    currency,
    revenue_basis: "inc-VAT gross",
    metrics: data.metrics.map((m) => ({
      metric: m.label,
      current: Math.round(m.current * 100) / 100,
      prior: Math.round(m.prior * 100) / 100,
      change_pct: m.deltaPct === null ? null : Math.round(m.deltaPct),
      unit: m.unit ?? (m.money ? "gbp" : "count"),
    })),
    brand_movers_up: data.brandMovers.up.map((m) => ({ brand: m.name, change_gbp_ex_vat: Math.round(m.delta) })),
    brand_movers_down: data.brandMovers.down.map((m) => ({ brand: m.name, change_gbp_ex_vat: Math.round(m.delta) })),
    weekly_anomalies: data.anomalies.map((a) => ({
      metric: a.label,
      this_week: Math.round(a.value),
      typical: Math.round(a.median),
      direction: a.direction,
    })),
  };

  try {
    const brand = await brandContext();
    const { text, model } = await aiComplete(
      "Store performance facts (use ONLY these):\n\n" + JSON.stringify(facts, null, 2),
      `${systemPrompt(currency)} ${brand}`,
      { maxTokens: 700 },
    );
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      const obj = JSON.parse(match[0]) as { headline?: string; body?: string; watch?: unknown };
      if (obj.headline) {
        const watch = Array.isArray(obj.watch) ? obj.watch.filter((w): w is string => typeof w === "string").slice(0, 3) : [];
        return { headline: obj.headline, body: obj.body ?? "", watch, model, ai: true };
      }
    }
  } catch {
    /* fall through to deterministic */
  }
  return fallbackNarrative(data, currency);
}
