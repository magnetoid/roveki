import { PageHeader } from "@/components/page-header";
import { DataAge } from "@/components/data-age";
import { DateRangePicker } from "@/components/date-range-picker";
import { StoreEventsCard } from "@/components/analytics/store-events-card";
import { storeEventCounts } from "@/lib/woo/store-events";
import { BarList } from "@/components/tremor/bar-list";
import { AreaChart } from "@/components/tremor/area-chart";
import { CohortHeatmap, type HeatRow } from "@/components/tremor/cohort-heatmap";
import { Histogram } from "@/components/tremor/histogram";
import { LeaderboardTable } from "@/components/tremor/leaderboard-table";
import { FunnelChart } from "@/components/tremor/funnel-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  retentionCohorts,
  acquisitionByMonth,
  cadenceHistogram,
  aovHistogram,
  productLeaderboard,
  brandPerformance,
  profitabilityTotals,
  topCustomers,
  regionBreakdown,
  rfmBandGrid,
  hasWin,
  type Win,
} from "@/lib/analytics/deepdive";
import { pipelineByStage } from "@/lib/analytics/insights";
import { assistedSalesSplit, assistedFunnel, assistedPipeline } from "@/lib/analytics/assisted";
import { crossSellOpportunities } from "@/lib/analytics/cross-sell";
import { CrossSellBoard } from "@/components/analytics/cross-sell-board";
import { ExplainChart } from "@/components/analytics/explain-chart";
import { isPluginEnabled } from "@/lib/plugins";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatNumber, formatRelative } from "@/lib/format";
import { requireCommerceUser } from "@/lib/session";
import { personalMailboxViewer } from "@/lib/email/accounts";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import {
  salesChannelMix,
  pushActivity,
  storeActivityFeed,
  riskHealth,
  type PulseWindow,
} from "@/lib/analytics/pulse";
import { DonutChart } from "@/components/tremor/donut-chart";
import { StoreOrdersWidget } from "@/components/analytics/store-orders-widget";
import { ActivityFeed } from "@/components/analytics/activity-feed";
import { Panel, StatStrip, type Stat } from "@/components/briefing/primitives";
import { BarRows, SplitBar, type BarRow } from "@/components/briefing/bars";
import { SectionFinding } from "@/components/briefing/notices";
import { Chip } from "@/components/briefing/chips";
import { pctChange } from "@/lib/analytics/briefing-copy";
import {
  acquisitionFinding,
  assistedCaption,
  crossSellCaption,
  customersFinding,
  discountRate,
  draftFunnelCaption,
  moneyFinding,
  monthLabel,
  productsFinding,
  rfmGridCaption,
} from "@/lib/analytics/analytics-copy";
import { SectionNav } from "./components/section-nav";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

type CompareMode = "prev" | "year";

/** Accept a date param only as a real YYYY-MM-DD calendar date; anything else
 * (typo, junk, hand-edited URL) becomes undefined rather than reaching a Postgres
 * `::date` cast (500) or `new Date("garbage")` in shiftISO (RangeError). */
function safeDay(raw: string | undefined): string | undefined {
  const s = raw?.trim();
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? undefined : s;
}

/** Shift an ISO date by n days. UTC math — the params are plain calendar dates. */
function shiftISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The comparison window for an inclusive from..to range (the windowed queries
 * treat `to` as inclusive via `< to + 1 day`): `prev` is the equal-length
 * window ending the day before `from`; `year` is the same dates 365 days back. */
function compareWindow(from: string, to: string, mode: CompareMode): Win {
  if (mode === "year") return { from: shiftISO(from, -365), to: shiftISO(to, -365) };
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { from: shiftISO(from, -days), to: shiftISO(from, -1) };
}

/**
 * The rail, and the reading order of the page. "Store activity" is not in the
 * artboard: the redesign shows four analysis sections and silently drops eight
 * live blocks (the push log, the order table, the store-event counts, the
 * channel mix and the activity feed). They are still the only surface some of
 * those things have, so they keep a named home at the foot rather than being
 * deleted — see the note on the section itself.
 */
const SECTIONS = [
  { id: "money", label: "Money" },
  { id: "acquisition", label: "Acquisition & retention" },
  { id: "products", label: "Products" },
  { id: "customers", label: "Customers" },
  { id: "activity", label: "Store activity" },
];

/** The three figures under the assisted/organic bar. Page-local composition of
 *  the briefing type scale, not a new primitive — one panel needs this shape. */
function Figures({ items }: { items: { key: string; label: string; value: string; note: string }[] }) {
  return (
    <div className="mt-3.5 flex flex-wrap gap-x-7 gap-y-3">
      {items.map((f) => (
        <div key={f.key} className="min-w-0">
          <div className="text-xs text-muted-foreground">{f.label}</div>
          <div className="text-base font-semibold tabular-nums text-foreground">{f.value}</div>
          <div className="text-xs text-muted-foreground">{f.note}</div>
        </div>
      ))}
    </div>
  );
}

export default async function AnalyticsDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; compare?: string }>;
}) {
  if (!(await isPluginEnabled("store"))) return <PluginDisabled title="Analytics" name="Online store" />;
  // A deactivated user keeps a valid signed cookie for ~30 days; the proxy admits
  // it but getCurrentUser() returns null. Block here so customer PII and revenue
  // aren't rendered to an offboarded account (mirrors contacts/page.tsx).
  const me = await requireCommerceUser();
  // The "explain this chart" buttons belong to the AI Insights plugin.
  const explainOn = await isPluginEnabled("ai-insights");

  const sp = await searchParams;
  const win: Win = { from: safeDay(sp.from), to: safeDay(sp.to) };
  const windowed = hasWin(win);

  // Comparison needs a closed range — a one-sided window has no defined length.
  const compareMode: CompareMode | undefined =
    sp.compare === "prev" || sp.compare === "year" ? sp.compare : undefined;
  const cmpWin = compareMode && win.from && win.to ? compareWindow(win.from, win.to, compareMode) : undefined;

  // Resolved first, not inside the batch: assistedPipeline needs it, and waiting
  // for the whole batch just to start that one query cost a serial round trip.
  // storeCurrency is itself cached, so this is effectively free.
  const currency = await storeCurrency();

  // Moved down from the home page in the Briefing redesign: the push log, the
  // order table and the activity feed are reference material, not a decision,
  // so they belong a level below the thing that opens with one.
  const now = new Date();
  const storeWin: PulseWindow = {
    from: londonDayStart(sp.from) ?? new Date(now.getTime() - 90 * 86_400_000),
    to: londonDayAfter(sp.to) ?? now,
  };
  const [salesChannel, pushLog, feed] = await Promise.all([
    salesChannelMix(storeWin),
    pushActivity(),
    storeActivityFeed(20, personalMailboxViewer(me)),
  ]);
  const [
    cohorts,
    acquisition,
    cadence,
    aov,
    products,
    brands,
    profit,
    customers,
    regions,
    rfm,
    pipeline,
    crossSell,
    cmpProfit,
    cmpAcquisition,
    assistedSplit,
    assistedFn,
    assistedPipe,
    storeEventStats,
    risk,
  ] = await Promise.all([
    retentionCohorts(),
    acquisitionByMonth(win),
    cadenceHistogram(win),
    aovHistogram(win),
    productLeaderboard(10, win),
    brandPerformance(win),
    profitabilityTotals(win),
    topCustomers(10, win),
    regionBreakdown(win),
    rfmBandGrid(),
    pipelineByStage(),
    crossSellOpportunities(12),
    cmpWin ? profitabilityTotals(cmpWin) : null,
    cmpWin ? acquisitionByMonth(cmpWin) : null,
    assistedSalesSplit(win),
    assistedFunnel(win),
    assistedPipeline(currency),
    storeEventCounts(30),
    riskHealth(),
  ]);

  const fmtMoney = (n: number) => formatCurrency(n, currency, 0);

  const compareTag = compareMode === "prev" ? "the previous period" : "last year";
  const compareLabel = compareMode === "prev" ? "Previous period" : "Last year";

  // Overlay the comparison series aligned by bucket index (bucket 1..N of each
  // window) so the curves are visually comparable; x labels stay on the current
  // window's buckets.
  const aligned = cmpAcquisition
    ? Array.from({ length: Math.max(acquisition.length, cmpAcquisition.length) }, (_, i) => ({
        x: acquisition[i]?.x ?? cmpAcquisition[i]?.x ?? "",
        y: acquisition[i]?.y,
        y2: cmpAcquisition[i]?.y,
      }))
    : acquisition.map((p) => ({ x: p.x, y: p.y }));
  const acquisitionSeries = aligned.map((p) => ({ ...p, x: monthLabel(p.x) }));

  /* ---- findings — computed, never written at request time (ADR 0016) ----- */

  const money = moneyFinding({
    net: profit.net,
    netPrior: cmpProfit?.net ?? null,
    netLabel: fmtMoney(profit.net),
    gross: profit.gross,
    discounts: profit.discounts,
    grossPrior: cmpProfit?.gross ?? null,
    discountsPrior: cmpProfit?.discounts ?? null,
    comparePhrase: compareTag,
  });

  const productRows = products.map((p) => ({
    product: String(p.product ?? "—"),
    units: Number(p.units) || 0,
    revenue: Number(p.revenue) || 0,
    repeat: Number(p.repeat) || 0,
  }));
  const productFind = productsFinding(productRows);

  const acquisitionFind = acquisitionFinding({
    months: acquisition,
    // cells[3] is month 3 — cells[0] is the join month itself and is always 100%.
    cohorts: cohorts.rows.map((r) => ({ label: r.label, m3: r.cells[3] ?? null })),
  });

  // The grid is fixed at 3 recency bands × 4 frequency bands, so these indices
  // are the bands themselves: [0][3] = ordered inside 30 days with 10+ orders,
  // [2][3] = 10+ orders and silent for over 90 days.
  const cantLose = rfm.counts[0]?.[3] ?? 0;
  const cantLoseDrifting = rfm.overdue[0]?.[3] ?? 0;
  const lapsedFrequent = rfm.counts[2]?.[3] ?? 0;
  const customerFind = customersFinding({ cantLose, drifting: cantLoseDrifting, total: rfm.total });
  const rfmCaption = rfmGridCaption({ lapsedFrequent, total: rfm.total });

  /* ---- money strip ------------------------------------------------------ */

  const rate = discountRate(profit.discounts, profit.gross);
  const priorRate = cmpProfit ? discountRate(cmpProfit.discounts, cmpProfit.gross) : null;
  const compared = (cur: number, prior: number | undefined): Pick<Stat, "pct" | "priorLabel" | "sub"> =>
    prior == null
      ? {}
      : { pct: pctChange(cur, prior), priorLabel: `vs ${fmtMoney(prior)}` };

  const stats: Stat[] = [
    { key: "net", label: "Net revenue", value: fmtMoney(profit.net), sub: "Gross order value less refunds", ...compared(profit.net, cmpProfit?.net) },
    { key: "refunds", label: "Refunds", value: fmtMoney(profit.refunds), sub: "Every refund issued in this range", ...compared(profit.refunds, cmpProfit?.refunds) },
    { key: "discounts", label: "Discounts", value: fmtMoney(profit.discounts), sub: "Coupons and cart discounts given", ...compared(profit.discounts, cmpProfit?.discounts) },
    {
      key: "discount-rate",
      label: "Discount rate",
      value: rate == null ? "—" : `${rate}%`,
      sub:
        rate == null
          ? "No paid orders in this range"
          : priorRate == null
            ? "of gross order value"
            : `of gross; ${priorRate}% in ${compareTag}`,
    },
  ];

  /* ---- assisted vs organic ---------------------------------------------- */

  const assistedTotal = assistedSplit.assisted.revenue + assistedSplit.organic.revenue;

  /* ---- draft funnel ------------------------------------------------------ */

  const funnelRows: BarRow[] = [
    {
      label: "Drafts created",
      value: formatNumber(assistedFn.created),
      pct: 100,
      colorVar: "var(--chart-1)",
    },
    {
      label: "Sent to store",
      value: formatNumber(assistedFn.sent),
      pct: assistedFn.created ? (assistedFn.sent / assistedFn.created) * 100 : 0,
      colorVar: "color-mix(in oklch, var(--chart-1) 70%, transparent)",
    },
    {
      label: "Paid",
      value: formatNumber(assistedFn.paid),
      pct: assistedFn.created ? (assistedFn.paid / assistedFn.created) * 100 : 0,
      colorVar: "var(--delta-up)",
    },
  ];

  /* ---- cohorts ----------------------------------------------------------- */

  // Column 0 is the join month, always 100% for every cohort — a sixth of the
  // grid's width spent on a constant.
  const cohortRows: HeatRow[] = cohorts.rows.map((r) => ({
    label: monthLabel(r.label),
    baseCount: r.baseCount,
    cells: r.cells.slice(1),
  }));

  /* ---- customers --------------------------------------------------------- */

  const topSpend = Math.max(...customers.map((c) => Number(c.spend) || 0), 1);
  const accountRows: BarRow[] = customers.map((c) => ({
    label: String(c.customer ?? "—"),
    value: `${fmtMoney(Number(c.spend) || 0)} · ${formatNumber(Number(c.orders) || 0)}`,
    pct: ((Number(c.spend) || 0) / topSpend) * 100,
    colorVar: "var(--chart-1)",
  }));

  // Two cells are tone-coded rather than tinted by size, because they mean
  // something a darker blue cannot say: a ten-plus-order account silent for
  // three months is not a big number, it is a loss in progress.
  const RFM_TONES: (HeatRow["tones"] & object)[] = [
    ["info", "info", "info", "info"],
    ["info", "info", "info", "warn"],
    ["neutral", "neutral", "risk", "risk"],
  ];
  const rfmRows: HeatRow[] = rfm.rowLabels.map((label, r) => ({
    label,
    cells: rfm.counts[r],
    intensity: rfm.counts[r].map((v) => (rfm.max > 0 ? v / rfm.max : 0)),
    tones: RFM_TONES[r],
  }));

  /* ---- cross-sell -------------------------------------------------------- */

  const latentTotal = crossSell.reduce((a, r) => a + (r.latentRevenue ?? 0), 0);
  const crossSellText = crossSellCaption({
    pairs: crossSell.length,
    latentLabel: latentTotal > 0 ? fmtMoney(latentTotal) : null,
  });

  const freshness = risk.lastSync
    ? `Data synced ${formatRelative(risk.lastSync)} from WooCommerce.`
    : "No WooCommerce sync has run yet — every figure below is empty until one does.";

  return (
    <div>
      {/* The H1 and the standing description come from PAGE_HELP["/analytics"],
          rendered by <PageIntro>; PageHeader therefore contributes only the
          controls on this route. */}
      <PageHeader title="Analytics">
        <DateRangePicker label="Order date" withCompare />
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <DataAge />
        {cmpWin ? (
          <Chip tone="info" why={`Comparing against ${cmpWin.from} – ${cmpWin.to}`}>
            vs {compareLabel.toLowerCase()}
          </Chip>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[186px_1fr] lg:gap-7">
        <SectionNav sections={SECTIONS} freshness={freshness} />

        <div className="flex min-w-0 flex-col gap-7">
          {/* ------------------------------------------------------ money --- */}
          <section className="flex flex-col gap-3.5">
            <SectionFinding id="money" eyebrow="Money" lead={money.lead}>
              {money.rest}
            </SectionFinding>

            <StatStrip stats={stats} />
            <p className="text-xs leading-[1.5] text-muted-foreground">
              Net revenue is gross order value (inc. VAT) less refunds. Refunds counts every refund issued in this
              range, including on orders that flipped to refunded — deliberately a wider figure than the refunds
              subtracted from net. Discount rate is discounts as a share of gross.
            </p>

            <div className="grid gap-3.5 lg:grid-cols-[1fr_340px]">
              <Panel
                title="CRM-assisted vs organic"
                caption={assistedCaption({
                  assistedPct: assistedSplit.assistedPct,
                  assistedRevenue: assistedSplit.assisted.revenue,
                  organicRevenue: assistedSplit.organic.revenue,
                })}
                action={
                  assistedTotal > 0 ? (
                    <span className="text-xs text-muted-foreground">of {fmtMoney(assistedTotal)} net paid</span>
                  ) : null
                }
              >
                {assistedTotal > 0 ? (
                  <SplitBar
                    segments={[
                      { key: "assisted", label: "Assisted", pct: assistedSplit.assistedPct, colorVar: "var(--chart-1)", onDark: true },
                      { key: "organic", label: "Organic", pct: 100 - assistedSplit.assistedPct, colorVar: "var(--muted)" },
                    ]}
                  />
                ) : null}
                <Figures
                  items={[
                    {
                      key: "assisted",
                      label: "Assisted",
                      value: fmtMoney(assistedSplit.assisted.revenue),
                      note: `${formatNumber(assistedSplit.assisted.orders)} orders`,
                    },
                    {
                      key: "organic",
                      label: "Organic",
                      value: fmtMoney(assistedSplit.organic.revenue),
                      note: `${formatNumber(assistedSplit.organic.orders)} orders`,
                    },
                    {
                      key: "pipeline",
                      label: "Open pipeline",
                      value: fmtMoney(assistedPipe.pipelineValue),
                      // The one live figure on a windowed page — say so, or it
                      // reads as part of the same range as everything beside it.
                      note: `${formatNumber(assistedPipe.openDrafts)} open drafts (now)`,
                    },
                  ]}
                />
              </Panel>

              <Panel title="Draft funnel" caption="Drafts created in this range, and how far each one got.">
                {assistedFn.created > 0 ? <BarRows rows={funnelRows} /> : null}
                <p className="mt-3 text-xs leading-[1.5] text-muted-foreground">
                  {draftFunnelCaption(assistedFn)}
                </p>
              </Panel>
            </div>

            <div className="grid gap-3.5 lg:grid-cols-2">
              <Panel
                title="Order value distribution"
                caption="How order values spread out. A long right tail means a few big baskets carry the period — set free-shipping or bulk thresholds just above the main cluster."
              >
                <Histogram data={aov} color="var(--chart-2)" />
              </Panel>
              <Panel
                title="Open deals by stage"
                caption="Deals still open, by stage. A stage where they pile up and stop is the bottleneck — a live snapshot, not this date range."
              >
                <FunnelChart data={pipeline.map((s) => ({ label: s.label, value: s.count }))} />
              </Panel>
            </div>
          </section>

          <div className="h-px bg-border" />

          {/* ---------------------------------- acquisition & retention --- */}
          <section className="flex flex-col gap-3.5">
            <SectionFinding id="acquisition" eyebrow="Acquisition &amp; retention" lead={acquisitionFind.lead}>
              {acquisitionFind.rest}
            </SectionFinding>

            <div className="grid gap-3.5 lg:grid-cols-2">
              <Panel
                title="New customers per month"
                caption="First-time buyers, counted in the month of their first paid order."
                action={
                  <span className="text-xs text-muted-foreground">{windowed ? "in range" : "last 12 months"}</span>
                }
              >
                <AreaChart data={acquisitionSeries} compareLabel={cmpAcquisition ? compareLabel : undefined} />
                {explainOn ? <ExplainChart kind="acquisition" title="New customer acquisition" data={acquisition} /> : null}
              </Panel>

              <Panel
                title="Retention cohorts"
                caption="Each row is a join-month cohort; a cell is the percentage of that cohort still ordering N months later. The join month itself is omitted — it is always 100%."
                action={<span className="text-xs text-muted-foreground">all-time</span>}
              >
                <CohortHeatmap
                  rows={cohortRows}
                  colLabels={cohorts.colLabels.slice(1)}
                  valueFormatter={(r) => String(Math.round(r * 100))}
                  emptyCell="—"
                  empty="No cohort has completed a month yet."
                />
              </Panel>
            </div>

            <Panel
              title="Purchase cadence"
              caption="Days between one order and the same customer's next. The peak is your typical reorder window — schedule replenishment nudges at about 80% of it."
            >
              <Histogram data={cadence} />
            </Panel>
          </section>

          <div className="h-px bg-border" />

          {/* --------------------------------------------------- products --- */}
          <section className="flex flex-col gap-3.5">
            <SectionFinding id="products" eyebrow="Products" lead={productFind.lead}>
              {productFind.rest}
            </SectionFinding>

            <Panel
              title="Top products"
              caption="Best sellers by net revenue in this range, with the units behind each and how many buyers came back. Margin is deliberately absent: cost of goods is switched off store-wide, so the column would be blank on every row."
              className="p-0"
            >
              <LeaderboardTable
                rank={false}
                empty="No product sold in this range."
                rows={products}
                columns={[
                  { key: "product", label: "Product", sub: "brand" },
                  { key: "units", label: "Units", bar: "track", width: "150px", format: formatNumber },
                  { key: "revenue", label: "Revenue", align: "right", width: "110px", format: fmtMoney },
                  { key: "repeat", label: "Repeat", align: "right", width: "84px", format: (n) => `${n}%` },
                ]}
              />
              <div className="px-3 pb-1">
                {explainOn ? <ExplainChart kind="products" title="Top products" data={products} /> : null}
              </div>
            </Panel>

            <Panel
              title="Cross-sell left on the table"
              caption={crossSellText}
              action={
                latentTotal > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {fmtMoney(latentTotal)} latent across {crossSell.length} pairs
                  </span>
                ) : null
              }
            >
              <CrossSellBoard rows={crossSell} currency={currency} />
              {explainOn ? <ExplainChart kind="crosssell" title="Cross-sell opportunities" data={crossSell} /> : null}
            </Panel>

            <Panel
              title="Brand performance"
              caption="Net revenue by brand in this range — your leverage in supplier conversations, and where range expansion pays."
            >
              <BarList data={brands} color="blue" valueFormatter={fmtMoney} />
              {explainOn ? <ExplainChart kind="brands" title="Brand performance" data={brands} /> : null}
            </Panel>
          </section>

          <div className="h-px bg-border" />

          {/* -------------------------------------------------- customers --- */}
          <section className="flex flex-col gap-3.5">
            <SectionFinding id="customers" eyebrow="Customers" lead={customerFind.lead}>
              {customerFind.rest}
            </SectionFinding>

            <div className="grid gap-3.5 lg:grid-cols-2">
              <Panel
                title="Top accounts by spend"
                caption="Highest-spending accounts in this range — ex-VAT and net of refunds. Bars are relative to the top account; the second figure is paid orders."
              >
                {accountRows.length > 0 ? (
                  <BarRows rows={accountRows} />
                ) : (
                  <p className="text-sm text-muted-foreground">No account spent anything in this range.</p>
                )}
                {explainOn ? <ExplainChart kind="top_customers" title="Top customers" data={customers} /> : null}
              </Panel>

              <Panel
                title="RFM grid"
                caption="Every customer placed by how recently they last ordered and how many paid orders they have placed. Cells are customer counts, not shares."
                action={<span className="text-xs text-muted-foreground">recency × frequency · all-time</span>}
              >
                {rfm.total > 0 ? (
                  <CohortHeatmap rows={rfmRows} colLabels={rfm.colLabels} valueFormatter={formatNumber} />
                ) : null}
                <p className="mt-3 text-xs leading-[1.5] text-muted-foreground">{rfmCaption}</p>
              </Panel>
            </div>

            <Panel
              title="Customers by region"
              caption="Where the base is concentrated — rep territories, local training events and regional campaigns all follow this."
            >
              <BarList data={regions} color="violet" />
            </Panel>
          </section>

          <div className="h-px bg-border" />

          {/* --------------------------------------------- store activity --- */}
          <section className="flex flex-col gap-3.5">
            <SectionFinding
              id="activity"
              eyebrow="Store activity"
              lead="Reference material, not a finding."
            >
              What the shop and the app have reported lately: raw counts, the channel mix, the push log and the
              order table. Nothing here is derived — it is the record the sections above are computed from.
            </SectionFinding>

            <StoreEventsCard counts={storeEventStats} days={30} />

            <div className="grid gap-3.5 lg:grid-cols-2">
              <Panel
                title="Sales channel mix"
                caption="Where orders were placed — storefront, admin, checkout blocks or the REST API."
              >
                <DonutChart data={salesChannel} centerLabel="orders" />
              </Panel>

              <Panel
                title="Omnisend push log"
                caption="Segment pushes the app has sent. Reads only; writes stay behind the master switch and never touch subscription or consent."
              >
                {pushLog.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No push activity yet.</p>
                ) : (
                  <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Segment</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead className="text-right">Tagged</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>When</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pushLog.map((row, i) => (
                          <TableRow key={i}>
                            <TableCell className="font-medium text-foreground whitespace-normal">{row.segment}</TableCell>
                            <TableCell className="text-label whitespace-normal">{row.action}</TableCell>
                            <TableCell className="text-right tabular-nums text-label whitespace-normal">
                              {formatNumber(row.tagged)}
                            </TableCell>
                            <TableCell className="whitespace-normal">
                              {/error|fail/i.test(row.status) ? (
                                <Chip tone="risk">{row.status}</Chip>
                              ) : (
                                <span className="text-muted-foreground">{row.status}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-muted-foreground whitespace-normal">{formatRelative(row.when)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                )}
              </Panel>
            </div>

            <StoreOrdersWidget currency={currency} />

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Recent activity</CardTitle>
              </CardHeader>
              <CardContent>
                <ActivityFeed items={feed} />
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
