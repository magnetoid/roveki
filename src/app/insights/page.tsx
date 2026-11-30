import { PageHeader } from "@/components/page-header";
import { DataAge } from "@/components/data-age";
import { DateRangePicker } from "@/components/date-range-picker";
import { SparkKpi } from "@/components/tremor/spark-kpi";
import { StatCard } from "@/components/tremor/stat";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StoreInsights } from "@/components/analytics/store-insights";
import { CrossSellBoard } from "@/components/analytics/cross-sell-board";
import { AiAdvice } from "@/components/analytics/ai-advice";
import { pulseKpis, riskHealth, type PulseWindow } from "@/lib/analytics/pulse";
import { computeStoreInsights } from "@/lib/analytics/insights-ai";
import { crossSellOpportunities } from "@/lib/analytics/cross-sell";
import { getInsightsSummary } from "@/lib/analytics/insights-summary";
import { storeCurrency } from "@/lib/analytics/queries";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { formatCurrency, formatNumber } from "@/lib/format";
import { requireCommerceUser } from "@/lib/session";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/**
 * AI Insights — the AI home under Analytics. Stitches together the store's
 * headline numbers (windowed KPIs), a plain-English "what changed" reading,
 * grounded advice, and the predictive/opportunity rollups — every figure comes
 * from the same read-only analytics as the rest of the app (nothing invented).
 */
export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  if (!(await isPluginEnabled("ai-insights"))) return <PluginDisabled title="AI Insights" name="AI Insights" />;
  await requireCommerceUser();

  const sp = await searchParams;
  const now = new Date();
  const win: PulseWindow = {
    from: londonDayStart(sp.from) ?? new Date(now.getTime() - 90 * 86_400_000),
    to: londonDayAfter(sp.to) ?? now,
  };

  const [kpis, insights, risk, summary, crossSell, currency] = await Promise.all([
    pulseKpis(win),
    computeStoreInsights(win),
    riskHealth(),
    getInsightsSummary(),
    crossSellOpportunities(8),
    storeCurrency(),
  ]);
  const fmtMoney = (n: number) => formatCurrency(n, currency);

  const periodQs = new URLSearchParams();
  if (sp.from) periodQs.set("from", sp.from);
  if (sp.to) periodQs.set("to", sp.to);
  const analyticsHref = `/analytics${periodQs.toString() ? `?${periodQs.toString()}` : ""}`;

  const dueReorder = summary.reorderOverdue + summary.reorderDueSoon;
  const churnDot =
    summary.avgChurnRisk == null ? undefined : summary.avgChurnRisk >= 60 ? "bg-rose-500" : summary.avgChurnRisk >= 35 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Insights"
        description="Your store's numbers with an AI reading and advice — a clear, AI-guided overview. Windowed KPIs reflect the selected period; customer, predictive and opportunity figures are all-time."
      >
        <DateRangePicker label="Period" emptyLabel="Last 90 days" />
      </PageHeader>

      <DataAge />

      {/* The AI's plain-English reading of what changed this period */}
      <StoreInsights data={insights} currency={currency} from={sp.from} to={sp.to} />

      {/* Headline KPIs for the period */}
      <div className="dc-stagger grid grid-cols-2 gap-4 md:grid-cols-4">
        {kpis.slice(0, 4).map((k) => (
          <SparkKpi
            key={k.key}
            label={k.label}
            value={k.money ? fmtMoney(k.value) : formatNumber(k.value)}
            spark={k.spark}
            current={k.current}
            prior={k.prior}
            href={analyticsHref}
          />
        ))}
      </div>

      {/* Grounded AI advice */}
      <AiAdvice />

      {/* Customer base + predictive rollups */}
      <div>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Customers &amp; predictions</h2>
        <div className="dc-stagger grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <StatCard
            label="Customers"
            value={formatNumber(summary.customers)}
            sub={`${formatNumber(summary.vip)} VIP · ${formatNumber(summary.active)} active`}
            href="/contacts"
          />
          <StatCard
            label="Predicted 12-mo value"
            value={fmtMoney(summary.totalPredictedClv)}
            sub="forecast ex-VAT (heuristic)"
            accentClass="before:bg-violet-500"
          />
          <StatCard
            label="Avg churn risk"
            value={summary.avgChurnRisk == null ? "—" : `${summary.avgChurnRisk}%`}
            sub="0 loyal · 100 likely to lapse"
            dotClass={churnDot}
          />
          <StatCard
            label="At-risk VIPs"
            value={formatNumber(risk.atRiskVip)}
            sub="win these back first"
            dotClass={risk.atRiskVip > 0 ? "bg-rose-500" : undefined}
            href="/contacts?segment=at-risk"
          />
          <StatCard
            label="Due for reorder"
            value={formatNumber(dueReorder)}
            sub={`${formatNumber(summary.reorderOverdue)} overdue · ${formatNumber(summary.reorderDueSoon)} soon`}
            dotClass={dueReorder > 0 ? "bg-amber-500" : undefined}
            href="/contacts?reorder=overdue"
          />
          <StatCard
            label="Lapsed"
            value={formatNumber(summary.lapsed)}
            sub="reactivate with a campaign"
            href="/contacts?segment=lapsed"
          />
          <StatCard label="Total spend to date" value={fmtMoney(summary.totalSpend)} sub="ex-VAT, all customers" />
        </div>
      </div>

      {/* Cross-sell opportunities */}
      <Card className="animate-rise">
        <CardHeader>
          <CardTitle>Opportunities</CardTitle>
          <CardDescription>
            Product pairs bought together (lift × reach × value) — the biggest latent revenue to unlock with a cross-sell.
            How to use: pick a pair, build a segment of the buyers who own one but not the other, and message them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {crossSell.length ? (
            <CrossSellBoard rows={crossSell} currency={currency} />
          ) : (
            <p className="text-sm text-muted-foreground">Not enough co-purchase history yet to surface cross-sell pairs.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
