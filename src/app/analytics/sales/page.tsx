import Link from "next/link";
import { RiShakeHandsLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/tremor/stat";
import { BarList } from "@/components/tremor/bar-list";
import { FunnelChart } from "@/components/tremor/funnel-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";
import { requireCommerceUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { getSalesAnalytics } from "@/lib/crm/deal-analytics";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function SalesAnalyticsPage() {
  if (!(await isPluginEnabled("deals"))) return <PluginDisabled title="Sales analytics" name="Deals & pipeline" />;
  const me = await requireCommerceUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Sales analytics" min="manager" />;

  const [a, currency] = await Promise.all([getSalesAnalytics(), storeCurrency()]);
  const { totals } = a;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales analytics"
        description="How the deal pipeline is performing — win rate, open value and weighted forecast, time to close, loss reasons and per-owner performance."
      />

      {totals.totalDeals === 0 ? (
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
      ) : (
        <>
          {/* KPIs */}
          <div className="dc-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Win rate"
              value={totals.winRate == null ? "—" : formatPercent(totals.winRate)}
              sub={`${formatNumber(totals.wonCount)} won · ${formatNumber(totals.lostCount)} lost`}
              accentClass="before:bg-emerald-500"
            />
            <StatCard
              label="Open pipeline"
              value={formatCurrency(totals.openValue, currency)}
              sub={`${formatNumber(totals.openCount)} open deals`}
              accentClass="before:bg-sky-500"
            />
            <StatCard
              label="Weighted forecast"
              value={formatCurrency(totals.weightedForecast, currency)}
              sub="open value × stage win-probability"
              accentClass="before:bg-violet-500"
            />
            <StatCard
              label="Avg days to close"
              value={totals.avgDaysToClose == null ? "—" : `${Math.round(totals.avgDaysToClose)}d`}
              sub="created → converted"
              accentClass="before:bg-amber-500"
            />
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">
            <strong>Win rate</strong> = converted ÷ (converted + lost), all time. The <strong>weighted forecast</strong> multiplies each open
            deal&apos;s value by its stage win-probability — the same weighting the Pipeline board uses.
          </p>

          {/* Funnel */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Stage funnel</CardTitle>
              <CardDescription>
                Where deals sit <em>right now</em>, in pipeline order. This is a snapshot approximation, not true stage-to-stage conversion — a
                deal only counts in its current stage, so stages it already passed through show lower than their historical throughput. Lost
                deals are excluded (see loss reasons below).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FunnelChart data={a.funnel.map((s) => ({ label: s.label, value: s.count }))} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Loss reasons */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Loss reasons</CardTitle>
                <CardDescription>
                  Why deals were marked lost. Recurring reasons (price, competitor, no response) tell you what to fix in the pitch or the
                  follow-up cadence.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {a.lossReasons.length ? (
                  <BarList color="rose" data={a.lossReasons.map((r) => ({ name: r.reason, value: r.count }))} />
                ) : (
                  <p className="text-sm text-muted-foreground">No lost deals yet.</p>
                )}
              </CardContent>
            </Card>

            {/* Created vs closed */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Created vs closed per month</CardTitle>
                <CardDescription>
                  Deals opened vs deals reaching a terminal stage (converted or lost) in each of the last 6 months. Created consistently
                  outpacing closed means the pipeline is silting up.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Month</TableHead>
                      <TableHead className="text-right">Created</TableHead>
                      <TableHead className="text-right">Closed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {a.monthly.map((m) => (
                      <TableRow key={m.month}>
                        <TableCell className="font-medium">{m.month}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatNumber(m.created)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatNumber(m.closed)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          {/* Per-owner performance */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Owner performance</CardTitle>
              <CardDescription>
                Open pipeline and recent wins per deal owner. Weighted = open value × stage win-probability; Won (90d) counts deals converted
                in the last 90 days.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Owner</TableHead>
                    <TableHead className="text-right">Open deals</TableHead>
                    <TableHead className="text-right">Open value</TableHead>
                    <TableHead className="text-right">Weighted</TableHead>
                    <TableHead className="text-right">Won (90d)</TableHead>
                    <TableHead className="text-right">Won value (90d)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {a.owners.map((o) => (
                    <TableRow key={o.ownerId ?? "unassigned"}>
                      <TableCell className="font-medium">{o.ownerName}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(o.openCount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(o.openValue, currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(o.weightedValue, currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(o.wonLast90Count)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(o.wonLast90Value, currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
