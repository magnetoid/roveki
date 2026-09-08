import Link from "next/link";
import { sql } from "drizzle-orm";
import { RiPlugLine } from "@/lib/icons/remix-shim";
import { getDb } from "@/db";
import { wooOrders } from "@/db/schema";
import {
  pulseKpis,
  revenueOrdersTrend,
  newVsReturning,
  orderStatusMix,
  salesChannelMix,
  pushActivity,
  riskHealth,
  storeActivityFeed,
  parseGrain,
} from "@/lib/analytics/pulse";
import { storeCurrency } from "@/lib/analytics/queries";
import { computeStoreInsights } from "@/lib/analytics/insights-ai";
import type { PulseWindow } from "@/lib/analytics/pulse";
import { GranularityPicker } from "@/components/analytics/granularity-picker";
import { requireCommerceUser } from "@/lib/session";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { personalMailboxViewer } from "@/lib/email/accounts";
import { PageHeader } from "@/components/page-header";
import { DataAge } from "@/components/data-age";
import { DateRangePicker } from "@/components/date-range-picker";
import { StatCard } from "@/components/tremor/stat";
import { SparkKpi } from "@/components/tremor/spark-kpi";
import { LineChart } from "@/components/tremor/line-chart";
import { DonutChart } from "@/components/tremor/donut-chart";
import { StoreOrdersWidget } from "@/components/analytics/store-orders-widget";
import { ComboChart } from "@/components/tremor/combo-chart";
import { ActivityFeed } from "@/components/analytics/activity-feed";
import { StoreInsights } from "@/components/analytics/store-insights";
import { SyncButton } from "@/components/sync-button";
import { SyncStatus } from "@/components/sync-status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

// Picker days resolve to LONDON midnights (londonDayStart/After) so the window
// aligns with every London-bucketed pulse query — server-local `new Date(...)`
// midnights were 01:00 London during BST, cutting the first hour of the range.

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; grain?: string }>;
}) {
  // Gate before any store data is read/rendered: redirects to /login (no session)
  // or /mfa-setup (workspace requires 2FA and this user hasn't enrolled), so the
  // dashboard's data never ships in the RSC payload to an ungated viewer.
  const me = await requireCommerceUser();
  const sp = await searchParams;
  const grain = parseGrain(sp.grain);
  const grainLabel = { day: "daily", week: "weekly", month: "monthly" }[grain];
  const db = await getDb();
  const [[orders]] = await Promise.all([db.select({ c: sql<number>`count(*)::int` }).from(wooOrders)]);
  const hasData = orders.c > 0;

  if (!hasData) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Overview"
          description="The headline numbers behind the CRM — revenue, customers, repeat rate and who's due to reorder. Sales data syncs from WooCommerce; segments push to Omnisend."
        >
          <Button render={<Link href="/settings/connectors" />} variant="outline" size="sm">
            <RiPlugLine /> Connections
          </Button>
          <SyncButton type="full" />
        </PageHeader>
        <SyncStatus />
        <Card>
          <CardHeader>
            <CardTitle>Getting started</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                Copy <code className="rounded bg-muted px-1">.env.example</code> to{" "}
                <code className="rounded bg-muted px-1">.env.local</code> with your WooCommerce REST keys and
                Omnisend API key.
              </li>
              <li>
                Validate them on <Link className="font-medium text-foreground underline" href="/settings/connectors">Connections</Link>.
              </li>
              <li>Click <span className="font-medium text-foreground">Full sync</span> to pull order history.</li>
              <li>
                Install prebuilt <Link className="font-medium text-foreground underline" href="/segments">segments</Link>, then export or push to Omnisend.
              </li>
            </ol>
          </CardContent>
        </Card>
      </div>
    );
  }

  // The picker writes ?from=&to= (yyyy-MM-dd). Default to the last 90 days.
  // `to` is exclusive: the day AFTER the selected end-day, so that day is included.
  const now = new Date();
  const viewer = personalMailboxViewer(me);
  const win: PulseWindow = {
    from: londonDayStart(sp.from) ?? new Date(now.getTime() - 90 * 86_400_000),
    to: londonDayAfter(sp.to) ?? now,
  };

  const [kpis, revTrend, nvr, orderStatus, salesChannel, pushLog, risk, feed, currency, insights] =
    await Promise.all([
      pulseKpis(win),
      revenueOrdersTrend(win, grain),
      newVsReturning(win, grain),
      orderStatusMix(win),
      salesChannelMix(win),
      pushActivity(),
      riskHealth(),
      storeActivityFeed(20, viewer),
      storeCurrency(),
      computeStoreInsights(win),
    ]);

  // Respect the app-wide "Show pennies" setting (Settings → Project preferences)
  // instead of forcing whole pounds — the Store Pulse KPIs were hard-coding 0
  // decimals, so pennies never showed here even with the setting on.
  const fmtMoney = (n: number) => formatCurrency(n, currency);

  // Drill-downs carry the current period to the destination where it's supported.
  const periodQs = new URLSearchParams();
  if (sp.from) periodQs.set("from", sp.from);
  if (sp.to) periodQs.set("to", sp.to);
  const periodSuffix = periodQs.toString() ? `?${periodQs.toString()}` : "";
  const analyticsHref = `/analytics${periodSuffix}`;

  return (
    <div className="space-y-6">
      <PageHeader title="Store Pulse" description="Revenue is gross order value (inc. VAT + shipping), matching WooCommerce/Omnisend; customer-level spend elsewhere is ex-VAT. KPIs, trend and mixes reflect the selected period (default: last 90 days).">
        <DateRangePicker label="Period" emptyLabel="Last 90 days" />
        <SyncButton type="incremental" />
      </PageHeader>

      <DataAge />

      <SyncStatus />

      {/* AI "what changed & why" for the selected period */}
      <StoreInsights data={insights} currency={currency} from={sp.from} to={sp.to} />

      {/* KPI sparkline row */}
      <div className="dc-stagger grid grid-cols-2 gap-4 md:grid-cols-3">
        {kpis.map((k) => (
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

      {/* Risk strip */}
      <div className="animate-rise grid grid-cols-2 gap-4 sm:grid-cols-3">
        <StatCard
          label="Due for reorder"
          value={formatNumber(risk.dueReorder)}
          sub="overdue or due soon"
          dotClass={risk.dueReorder > 0 ? "bg-amber-500" : undefined}
          href="/contacts?reorder=overdue"
        />
        <StatCard
          label="At-risk VIP"
          value={formatNumber(risk.atRiskVip)}
          sub="lifecycle at_risk + VIP band"
          dotClass={risk.atRiskVip > 0 ? "bg-rose-500" : undefined}
          href="/contacts?lifecycle=At-Risk"
        />
        <StatCard
          label="Last sync"
          value={risk.lastSync ? formatRelative(risk.lastSync) : "—"}
          sub={risk.lastSyncStatus ?? undefined}
        />
      </div>

      {/* Revenue + orders trend */}
      <div className="animate-rise">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">Revenue &amp; orders · {grainLabel}</CardTitle>
            <GranularityPicker />
          </CardHeader>
          <CardContent>
            {/* `currency` (a string) instead of formatter functions — this is a server
                page and function props can't cross the RSC boundary. */}
            <ComboChart
              data={revTrend}
              index="x"
              bars={[{ key: "revenue", name: "Revenue" }]}
              lines={[{ key: "orders", name: "Orders" }]}
              currency={currency}
              barsAsLines
            />
          </CardContent>
        </Card>
      </div>

      {/* New vs returning */}
      <div className="animate-rise">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New vs returning customers · {grainLabel}</CardTitle>
          </CardHeader>
          <CardContent>
            <LineChart
              data={nvr}
              series={[
                { key: "new", name: "New" },
                { key: "returning", name: "Returning" },
              ]}
            />
          </CardContent>
        </Card>
      </div>

      {/* Order status + sales channel donuts */}
      <div className="animate-rise grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Order status mix</CardTitle>
          </CardHeader>
          <CardContent>
            <DonutChart data={orderStatus} centerLabel="orders" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sales channel mix</CardTitle>
          </CardHeader>
          <CardContent>
            <DonutChart data={salesChannel} centerLabel="orders" />
          </CardContent>
        </Card>
      </div>

      {/* Orders widget — own date window + per-status toggles */}
      <div className="animate-rise">
        <StoreOrdersWidget currency={currency} />
      </div>

      {/* Omnisend push activity */}
      <div className="animate-rise">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Omnisend push log</CardTitle>
          </CardHeader>
          <CardContent>
            {pushLog.length === 0 ? (
              <p className="text-sm text-muted-foreground">No push activity yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="pb-2 pr-4 font-medium">Segment</th>
                      <th className="pb-2 pr-4 font-medium">Action</th>
                      <th className="pb-2 pr-4 font-medium">Tagged</th>
                      <th className="pb-2 pr-4 font-medium">Status</th>
                      <th className="pb-2 font-medium">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pushLog.map((row, i) => (
                      <tr key={i} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                        <td className="py-2.5 pr-4 font-medium">{row.segment}</td>
                        <td className="py-2.5 pr-4 text-muted-foreground">{row.action}</td>
                        <td className="py-2.5 pr-4 tabular-nums">{formatNumber(row.tagged)}</td>
                        <td className="py-2.5 pr-4">
                          {/error|fail/i.test(row.status) ? (
                            <span className="inline-flex items-center rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-400">
                              {row.status}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{row.status}</span>
                          )}
                        </td>
                        <td className="py-2.5 text-muted-foreground">{formatRelative(row.when)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Activity feed */}
      <div className="animate-rise">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            <ActivityFeed items={feed} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
