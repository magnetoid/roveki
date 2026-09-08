import { PageHeader } from "@/components/page-header";
import { DataAge } from "@/components/data-age";
import { DateRangePicker } from "@/components/date-range-picker";
import { StatCard } from "@/components/tremor/stat";
import { StoreEventsCard } from "@/components/analytics/store-events-card";
import { storeEventCounts } from "@/lib/woo/store-events";
import { BarList } from "@/components/tremor/bar-list";
import { AreaChart } from "@/components/tremor/area-chart";
import { CohortHeatmap } from "@/components/tremor/cohort-heatmap";
import { Histogram } from "@/components/tremor/histogram";
import { LeaderboardTable } from "@/components/tremor/leaderboard-table";
import { FunnelChart } from "@/components/tremor/funnel-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  rfmGrid,
  hasWin,
  type Win,
} from "@/lib/analytics/deepdive";
import { pipelineByStage } from "@/lib/analytics/insights";
import { assistedSalesSplit, assistedFunnel, assistedPipeline } from "@/lib/analytics/assisted";
import { crossSellOpportunities } from "@/lib/analytics/cross-sell";
import { CrossSellBoard } from "@/components/analytics/cross-sell-board";
import { ExplainChart } from "@/components/analytics/explain-chart";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatNumber } from "@/lib/format";
import { requireCommerceUser } from "@/lib/session";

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

export default async function AnalyticsDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; compare?: string }>;
}) {
  // A deactivated user keeps a valid signed cookie for ~30 days; the proxy admits
  // it but getCurrentUser() returns null. Block here so customer PII and revenue
  // aren't rendered to an offboarded account (mirrors contacts/page.tsx).
  await requireCommerceUser();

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
    rfmGrid(),
    pipelineByStage(),
    crossSellOpportunities(12),
    cmpWin ? profitabilityTotals(cmpWin) : null,
    cmpWin ? acquisitionByMonth(cmpWin) : null,
    assistedSalesSplit(win),
    assistedFunnel(win),
    assistedPipeline(currency),
    storeEventCounts(30),
  ]);

  const fmtMoney = (n: number) => formatCurrency(n, currency, 0);

  const compareTag = compareMode === "prev" ? "previous period" : "last year";
  const compareLabel = compareMode === "prev" ? "Previous period" : "Last year";
  const deltaSub = (cur: number, prev: number): string => {
    if (!prev) return `— vs ${compareTag}`;
    const pct = ((cur - prev) / Math.abs(prev)) * 100;
    return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}% vs ${compareTag}`;
  };

  // Overlay the comparison series aligned by bucket index (bucket 1..N of each
  // window) so the curves are visually comparable; x labels stay on the current
  // window's buckets.
  const acquisitionSeries = cmpAcquisition
    ? Array.from({ length: Math.max(acquisition.length, cmpAcquisition.length) }, (_, i) => ({
        x: acquisition[i]?.x ?? cmpAcquisition[i]?.x ?? "",
        y: acquisition[i]?.y,
        y2: cmpAcquisition[i]?.y,
      }))
    : acquisition;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Deep-dive reporting behind your day-to-day work: retention cohorts, acquisition, spend distribution, leaderboards and the RFM grid. Pick a date range to re-derive the period charts from raw orders — leave it clear for all-time."
      >
        <DateRangePicker label="Order date" withCompare />
      </PageHeader>

      <DataAge />

      {windowed ? (
        <p className="-mt-2 text-xs text-muted-foreground">
          Showing orders in the selected range. Retention cohorts and the RFM grid stay all-time by design —
          they need every customer’s full order history to be meaningful.
          {cmpWin ? ` KPIs and the acquisition chart compare against ${compareTag} (${cmpWin.from} – ${cmpWin.to}).` : ""}
        </p>
      ) : null}

      {/* Profitability strip */}
      <div className="dc-stagger grid grid-cols-2 gap-4 md:grid-cols-3">
        <StatCard
          label="Net revenue"
          value={fmtMoney(profit.net)}
          sub={cmpProfit ? deltaSub(profit.net, cmpProfit.net) : undefined}
        />
        <StatCard
          label="Refunds"
          value={fmtMoney(profit.refunds)}
          sub={cmpProfit ? deltaSub(profit.refunds, cmpProfit.refunds) : undefined}
        />
        <StatCard
          label="Discounts"
          value={fmtMoney(profit.discounts)}
          sub={cmpProfit ? deltaSub(profit.discounts, cmpProfit.discounts) : undefined}
        />
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">
        Gross order value (inc. VAT) less refunds, and how much you give back as refunds and discounts. <strong>How to use:</strong> watch
        refunds and discounts as a share of net — if they creep up, tighten returns handling or discount rules.
      </p>

      <StoreEventsCard counts={storeEventStats} days={30} />

      {/* CRM-assisted sales — how much of store revenue the CRM drives, + the draft funnel */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">CRM-assisted sales</CardTitle>
          <CardDescription>
            Net paid revenue from orders your team created in the CRM (a draft that became a store order) vs organic
            store orders, over the selected range — plus how order drafts convert. <strong>How to use:</strong> track the
            assisted share and the draft → paid conversion to see the CRM’s contribution to sales.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard label="Assisted revenue" value={fmtMoney(assistedSplit.assisted.revenue)} sub={`${formatNumber(assistedSplit.assisted.orders)} orders`} />
            <StatCard label="Organic revenue" value={fmtMoney(assistedSplit.organic.revenue)} sub={`${formatNumber(assistedSplit.organic.orders)} orders`} />
            <StatCard label="Assisted share" value={`${assistedSplit.assistedPct}%`} sub="of paid revenue" />
            <StatCard label="Open pipeline" value={fmtMoney(assistedPipe.pipelineValue)} sub={`${formatNumber(assistedPipe.openDrafts)} open drafts (now)`} />
          </div>
          <div>
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              Draft funnel — drafts created in the range, and how far they got
            </div>
            {assistedFn.created > 0 ? (
              <FunnelChart
                data={[
                  { label: "Drafts created", value: assistedFn.created },
                  { label: "Sent to store", value: assistedFn.sent },
                  { label: "Paid", value: assistedFn.paid },
                ]}
                valueFormatter={(n) => formatNumber(n)}
              />
            ) : (
              <div className="rounded-md border border-dashed bg-muted/20 px-3 py-6 text-center text-xs text-muted-foreground">
                No order drafts were created in this range.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Retention cohort heatmap */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">Retention cohorts</CardTitle>
          <CardDescription>
            Each row is a join-month cohort; cells show the % still ordering N months later. <strong>How to use:</strong> read down a column to
            see whether newer cohorts retain better than older ones — falling columns mean retention is slipping.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CohortHeatmap rows={cohorts.rows} colLabels={cohorts.colLabels} />
        </CardContent>
      </Card>

      {/* Acquisition by month */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">
            New customer acquisition{windowed ? "" : " — last 12 months"}
          </CardTitle>
          <CardDescription>
            First-time customers won each month. <strong>How to use:</strong> judge whether marketing is growing the base or just replacing churn —
            compare the trend against your retention cohorts above.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AreaChart data={acquisitionSeries} compareLabel={cmpAcquisition ? compareLabel : undefined} />
          <ExplainChart kind="acquisition" title="New customer acquisition" data={acquisition} />
        </CardContent>
      </Card>

      {/* Histograms */}
      <div className="animate-rise grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Purchase cadence (days)</CardTitle>
            <CardDescription>
              Distribution of days between repeat orders. <strong>How to use:</strong> the peak is your typical reorder window — schedule
              replenishment reminders at ~80% of it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Histogram data={cadence} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Average order value distribution</CardTitle>
            <CardDescription>
              How order values spread out. <strong>How to use:</strong> a long right tail means a few big orders carry revenue — set free-shipping or
              bulk-discount thresholds just above the main cluster to nudge bigger baskets.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Histogram data={aov} color="var(--chart-2)" />
          </CardContent>
        </Card>
      </div>

      {/* Product leaderboard */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">Top products</CardTitle>
          <CardDescription>
            Best sellers by units, with revenue, margin and repeat rate. <strong>How to use:</strong> a high-volume but low-margin line is a candidate
            for a price or cost-of-goods review; a high repeat rate is a safe bet to promote.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <LeaderboardTable
            rows={products}
            columns={[
              { key: "product", label: "Product" },
              {
                key: "units",
                label: "Units",
                bar: true,
                align: "right",
                format: formatNumber,
              },
              { key: "revenue", label: "Revenue", align: "right", format: fmtMoney },
              { key: "margin", label: "Margin", align: "right", format: (n) => `${n}%` },
              { key: "repeat", label: "Repeat", align: "right", format: (n) => `${n}%` },
            ]}
          />
          <ExplainChart kind="products" title="Top products" data={products} />
        </CardContent>
      </Card>

      {/* Cross-sell opportunities (market-basket) */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">Cross-sell opportunities</CardTitle>
          <CardDescription>
            Where the market basket says there’s money left on the table: accounts that buy the first product but
            rarely the strongly-associated second one. <strong>Lift</strong> is how many times more likely the pair is
            than chance; <strong>attach rate</strong> is how often anchor-buyers also take the partner; latent revenue
            is an estimate (unbought accounts × partner price). <strong>How to use:</strong> work the top rows into
            reorder conversations or a targeted, consented campaign — the nudge drafts from each customer’s profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <CrossSellBoard rows={crossSell} currency={currency} />
          <div className="px-4">
            <ExplainChart kind="crosssell" title="Cross-sell opportunities" data={crossSell} />
          </div>
        </CardContent>
      </Card>

      {/* Brands & Pipeline */}
      <div className="animate-rise grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Brand performance</CardTitle>
            <CardDescription>
              Revenue by brand. <strong>How to use:</strong> see which suppliers actually drive the business — your leverage in supplier negotiations and
              where to focus range expansion.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarList data={brands} color="blue" />
            <ExplainChart kind="brands" title="Brand performance" data={brands} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pipeline funnel</CardTitle>
            <CardDescription>
              Open deals by stage. <strong>How to use:</strong> a stage where deals pile up and stop is your bottleneck — work those before chasing new
              leads.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FunnelChart data={pipeline.map((s) => ({ label: s.label, value: s.count }))} />
          </CardContent>
        </Card>
      </div>

      {/* Top customers */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="text-base">Top customers</CardTitle>
          <CardDescription>
            Highest-spending accounts. <strong>How to use:</strong> these are your VIPs — make sure each has an owner, a reorder plan, and isn&apos;t
            drifting overdue (cross-check the customer health score).
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <LeaderboardTable
            rows={customers}
            columns={[
              { key: "customer", label: "Customer" },
              { key: "spend", label: "Spend", bar: true, align: "right", format: fmtMoney },
              {
                key: "orders",
                label: "Paid orders",
                align: "right",
                format: formatNumber,
              },
            ]}
          />
          <ExplainChart kind="top_customers" title="Top customers" data={customers} />
        </CardContent>
      </Card>

      {/* Region & RFM */}
      <div className="animate-rise grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Customers by region</CardTitle>
            <CardDescription>
              Where customers are concentrated. <strong>How to use:</strong> plan rep territories, local training events and regional campaigns around
              your densest areas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarList data={regions} color="violet" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">RFM grid (recency × frequency)</CardTitle>
            <CardDescription>
              Customers bucketed by how recently (rows) and how often (columns) they buy; each cell&apos;s % is its size relative to the busiest bucket (the largest = 100%). <strong>How to use:</strong>
              top-right = champions to protect, bottom-left = lapsed to win back, recent-but-infrequent = nurture toward a second order.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CohortHeatmap
              rows={rfm.rows}
              colLabels={rfm.colLabels}
              valueFormatter={(r) => `${Math.round(r * 100)}%`}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
