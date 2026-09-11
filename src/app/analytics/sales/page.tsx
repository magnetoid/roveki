import Link from "next/link";
import { RiShakeHandsLine } from "@/lib/icons/remix-shim";
import { EmptyState } from "@/components/ui/empty-state";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { Answer, BarRows, Panel, StatStrip, type BarRow, type Stat } from "@/components/briefing/primitives";
import { FlowBars, type FlowBarRow } from "@/components/briefing/bars";
import { Chip } from "@/components/briefing/chips";
import { MiniTable } from "@/components/briefing/rows";
import { TONE_TEXT } from "@/components/briefing/tone";
import { isPluginEnabled } from "@/lib/plugins";
import { requireCommerceUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { getSalesAnalytics } from "@/lib/crm/deal-analytics";
import { monthLabels, salesNarrative, topLossReasons, unownedClause } from "@/lib/crm/sales-copy";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * Sales analytics — pipeline truth.
 *
 * The page opens with a VERDICT ("deals are being created faster than they
 * close — 3 months running"), not with a chart, and every claim in it is
 * arithmetic done in `sales-copy.ts` over numbers `getSalesAnalytics()`
 * queried. Nothing here is written at request time and nothing calls a model:
 * see ADR 0016, and the tests beside that module.
 *
 * There is deliberately NO delta on open pipeline, weighted forecast or average
 * days to close. `deals` keeps no stage history — only created/updated/closed
 * and an expected-close date — so what was open or weighted 90 days ago cannot
 * be reconstructed. A cell with no honest prior renders its explainer instead
 * of a placeholder comparison.
 *
 * The h1 and the friendly summary come from PAGE_HELP["/analytics/sales"] via
 * PageIntro in the app shell, which is why this page renders no title of its
 * own (and why `<PageHeader>` here was a no-op that has been removed).
 */
export default async function SalesAnalyticsPage() {
  if (!(await isPluginEnabled("deals"))) return <PluginDisabled title="Sales analytics" name="Deals & pipeline" />;
  const me = await requireCommerceUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Sales analytics" min="manager" />;

  const [a, currency] = await Promise.all([getSalesAnalytics(), storeCurrency()]);
  const { totals } = a;

  if (totals.totalDeals === 0) {
    return (
      <EmptyState
        icon={RiShakeHandsLine}
        title="No deals yet"
        description="Create deals from a customer profile or the Deals page and the pipeline analytics will appear here."
        action={
          <Link href="/deals" className="text-sm font-medium text-primary hover:underline">
            Go to Deals →
          </Link>
        }
      />
    );
  }

  /* ---- the answer ------------------------------------------------------ */

  const narrative = salesNarrative({
    totalDeals: totals.totalDeals,
    openCount: totals.openCount,
    wonCount: totals.wonCount,
    lostCount: totals.lostCount,
    winRate: totals.winRate,
    monthly: a.monthly,
    currentMonth: a.currentMonth,
    recent: a.closeWindows.recent,
    prior: a.closeWindows.prior,
    topLossReason: a.lossReasons[0] ?? null,
    overdueExpectedClose: a.expectedClose.overdue,
    missingExpectedClose: a.expectedClose.missing,
  });

  /* ---- the strip ------------------------------------------------------- */

  const stats: Stat[] = [
    {
      key: "win-rate",
      label: "Win rate",
      value: formatPercent(totals.winRate),
      sub: `${formatNumber(totals.wonCount)} won · ${formatNumber(totals.lostCount)} lost, all time`,
    },
    {
      key: "open-pipeline",
      label: "Open pipeline",
      value: formatCurrency(totals.openValue, currency),
      sub: `${formatNumber(totals.openCount)} open ${totals.openCount === 1 ? "deal" : "deals"}`,
      href: "/deals",
    },
    {
      key: "weighted",
      label: "Weighted forecast",
      value: formatCurrency(totals.weightedForecast, currency),
      sub: "value × stage win-probability",
    },
    {
      key: "avg-days",
      label: "Avg days to close",
      value: totals.avgDaysToClose == null ? "—" : `${Math.round(totals.avgDaysToClose)}d`,
      sub: "created → converted",
    },
  ];

  /* ---- loss reasons ---------------------------------------------------- */

  // Bars are sized against the TOP reason, not against all lost deals: a top
  // reason at 37% would otherwise draw a third of a track and read as minor.
  // The printed figure is the share of all lost deals, and the caption says so.
  const lossBars = topLossReasons(a.lossReasons, totals.lostCount);
  const topLossCount = lossBars[0]?.count ?? 0;
  const lossRows: BarRow[] = lossBars.map((b, i) => ({
    label: b.reason,
    value: `${formatNumber(b.count)} · ${b.share}%`,
    pct: topLossCount > 0 ? (b.count / topLossCount) * 100 : 0,
    colorVar: i === 0 ? "var(--chart-5)" : "color-mix(in oklch, var(--chart-5) 55%, transparent)",
  }));

  /* ---- created vs closed ----------------------------------------------- */

  const labels = monthLabels(a.monthly.map((m) => m.month));
  const flowRows: FlowBarRow[] = a.monthly.map((m, i) => ({
    label: labels[i],
    a: m.created,
    b: m.closed,
  }));
  const hasFlow = a.monthly.some((m) => m.created > 0 || m.closed > 0);

  /* ---- owners ---------------------------------------------------------- */

  // An owner with no open deals and no recent win has nothing to report; the
  // row would be six em dashes. Unassigned is kept whenever it holds a deal —
  // it is the one "empty" row that is itself the finding — and forced last,
  // because it is a gap in coverage, not a rep to rank.
  const owners = a.owners
    .filter((o) => o.openCount > 0 || o.wonLast90Count > 0)
    .sort((x, y) => Number(x.ownerId == null) - Number(y.ownerId == null));
  const hiddenOwners = a.owners.length - owners.length;
  const unowned = unownedClause(owners.find((o) => o.ownerId == null)?.openCount ?? 0);

  const dash = <span className="text-muted-foreground">—</span>;

  /* ---- stage snapshot -------------------------------------------------- */

  // The artboard drops the funnel; the information does not deserve to go with
  // it, so it is rehomed here as the same ranked-bar language as everything
  // else on the page rather than a second chart idiom. (/deals renders its own
  // per-stage funnel, so this is a convenience, not the only copy.)
  const stageTotal = a.funnel.reduce((s, f) => s + f.count, 0);
  const topStage = Math.max(...a.funnel.map((f) => f.count), 0);
  const stageRows: BarRow[] = a.funnel.map((f) => ({
    label: f.label,
    value: `${formatNumber(f.count)} · ${stageTotal > 0 ? Math.round((f.count / stageTotal) * 100) : 0}%`,
    pct: topStage > 0 ? (f.count / topStage) * 100 : 0,
    colorVar: "var(--chart-1)",
  }));

  return (
    <div className="space-y-6">
      <Answer
        eyebrow={`Where the pipeline stands · ${formatNumber(totals.totalDeals)} deals to date`}
        lead={narrative.lead}
        support={narrative.support}
      />

      <div className="space-y-2.5">
        <StatStrip stats={stats} cols={4} />
        <p className="text-[12.5px] leading-[1.55] text-muted-foreground">
          <strong className="font-bold text-foreground">Win rate</strong> = converted ÷ (converted + lost), all time.
          The <strong className="font-bold text-foreground">weighted forecast</strong> multiplies each open deal&apos;s
          value by its stage win-probability — the same weighting the Pipeline board uses. Open pipeline, forecast and
          time to close carry no comparison because deals keep no stage history, so there is no honest prior period to
          measure them against.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title="Loss reasons"
          caption="Why deals were marked lost. Bars are sized against the most common reason; the figure beside each is that reason's share of all lost deals."
          action={
            <span className="text-[12px] tabular-nums text-muted-foreground">
              {formatNumber(totals.lostCount)} lost {totals.lostCount === 1 ? "deal" : "deals"}
            </span>
          }
        >
          {lossRows.length > 0 ? (
            <>
              <BarRows rows={lossRows} />
              <p className="mt-3 text-[12px] leading-[1.5] text-muted-foreground">{narrative.lossCaption}</p>
            </>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">No lost deals yet.</p>
          )}
        </Panel>

        <Panel
          title="Created vs closed"
          caption="Deals opened against deals reaching a terminal stage, per calendar month. Both series share one scale, so the pair is comparable at a glance."
          action={
            narrative.silting ? (
              <Chip
                tone="warn"
                dot
                why={`Created has outpaced closed for ${narrative.siltingStreak} completed months. The current, partial month is excluded.`}
              >
                Silting up
              </Chip>
            ) : null
          }
        >
          {hasFlow ? (
            <>
              <FlowBars rows={flowRows} aLabel="Created" bLabel="Closed" format={formatNumber} />
              <p className="mt-3 text-[12px] leading-[1.5] text-muted-foreground">{narrative.flowCaption}</p>
            </>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">{narrative.flowCaption}</p>
          )}
        </Panel>
      </div>

      <Panel
        title="Owner performance"
        caption={
          <>
            Open pipeline and recent wins per deal owner. Weighted = open value × stage win-probability; Won 90d counts
            deals converted in the last 90 days.
            {unowned ? ` ${unowned}` : ""}
            {hiddenOwners > 0
              ? ` ${formatNumber(hiddenOwners)} ${hiddenOwners === 1 ? "owner is" : "owners are"} hidden with no open deals and no win in the last 90 days.`
              : ""}
          </>
        }
      >
        <MiniTable
          columns={[
            { key: "owner", label: "Owner" },
            { key: "open", label: "Open", align: "right" },
            { key: "open-value", label: "Open value", align: "right" },
            { key: "weighted", label: "Weighted", align: "right" },
            { key: "won", label: "Won 90d", align: "right" },
            { key: "won-value", label: "Won value 90d", align: "right" },
          ]}
          empty="No owner holds an open deal or has converted one in the last 90 days."
          rows={owners.map((o) => ({
            key: o.ownerId == null ? "unassigned" : String(o.ownerId),
            cells: [
              o.ownerId == null ? <span className="text-muted-foreground">Unassigned</span> : o.ownerName,
              o.ownerId == null && o.openCount > 0 ? (
                <span className={cn("font-bold", TONE_TEXT.warn)}>{formatNumber(o.openCount)}</span>
              ) : (
                formatNumber(o.openCount)
              ),
              formatCurrency(o.openValue, currency),
              formatCurrency(o.weightedValue, currency),
              o.wonLast90Count > 0 ? (
                <span className={cn("font-bold", TONE_TEXT.ok)}>{formatNumber(o.wonLast90Count)}</span>
              ) : (
                dash
              ),
              o.wonLast90Count > 0 ? (
                <span className="font-bold text-foreground">{formatCurrency(o.wonLast90Value, currency)}</span>
              ) : (
                dash
              ),
            ],
          }))}
        />
      </Panel>

      <Panel
        title="Stage snapshot"
        caption="Where deals sit right now, in pipeline order. A snapshot approximation, not true stage-to-stage conversion — a deal only counts in its CURRENT stage, so stages it has already passed through read lower than their historical throughput. Lost deals are excluded; see loss reasons above."
        action={
          <Link href="/deals" className="text-[12px] font-bold text-muted-foreground hover:text-foreground">
            Open pipeline →
          </Link>
        }
      >
        {stageTotal > 0 ? (
          <BarRows rows={stageRows} />
        ) : (
          <p className="text-[12.5px] text-muted-foreground">
            Every deal so far has been marked lost, so no stage is holding one.
          </p>
        )}
      </Panel>
    </div>
  );
}
