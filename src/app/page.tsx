import Link from "next/link";
import { redirect } from "next/navigation";
import { isStoreOn } from "@/lib/plugins";
import { sql } from "drizzle-orm";
import { PlugIcon } from "lucide-react";
import { getDb } from "@/db";
import { wooOrders } from "@/db/schema";
import {
  pulseKpis,
  revenueOrdersTrend,
  newVsReturning,
  orderStatusMix,
  riskHealth,
  parseGrain,
} from "@/lib/analytics/pulse";
import { briefingQueues, newCustomersKpi } from "@/lib/analytics/briefing";
import { briefingHeadline, pctChange } from "@/lib/analytics/briefing-copy";
import { storeCurrency } from "@/lib/analytics/queries";
import type { PulseWindow } from "@/lib/analytics/pulse";
import { GranularityPicker } from "@/components/analytics/granularity-picker";
import { requireCommerceUser } from "@/lib/session";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { PageHeader } from "@/components/page-header";
import { DateRangePicker } from "@/components/date-range-picker";
import { ComboChart } from "@/components/tremor/combo-chart";
import { SyncButton } from "@/components/sync-button";
import { SyncStatus } from "@/components/sync-status";
import {
  Answer,
  BarRows,
  DataHealth,
  Panel,
  QueueCard,
  StatStrip,
  type BarRow,
  type HealthRow,
  type Stat,
} from "@/components/briefing/primitives";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { appLocale, formatCurrency, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

// Picker days resolve to LONDON midnights (londonDayStart/After) so the window
// aligns with every London-bucketed pulse query — server-local `new Date(...)`
// midnights were 01:00 London during BST, cutting the first hour of the range.

/** Short money for the prose ("£18.4k"), where the exact pound is noise. */
function compactMoney(n: number, currency: string) {
  if (Math.abs(n) < 1000) return formatCurrency(n, currency);
  return `${formatCurrency(Math.round(n / 100) / 10, currency).replace(/\.0$/, "")}k`;
}

/** How stale is too stale. A sync that has not run in a day is not "recent". */
function freshness(when: Date | string | null, warnHours: number): HealthRow["state"] {
  if (!when) return "stale";
  const age = Date.now() - new Date(when).getTime();
  if (age > warnHours * 2 * 3_600_000) return "stale";
  if (age > warnHours * 3_600_000) return "warn";
  return "ok";
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; grain?: string }>;
}) {
  // No online store: there is nothing to show here, so land on My Day.
  if (!(await isStoreOn())) redirect("/dashboard");
  // Gate before any store data is read/rendered: redirects to /login (no session)
  // or /mfa-setup (workspace requires 2FA and this user hasn't enrolled), so the
  // dashboard's data never ships in the RSC payload to an ungated viewer.
  const me = await requireCommerceUser();
  const sp = await searchParams;
  const grain = parseGrain(sp.grain);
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
            <PlugIcon /> Connections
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
  const win: PulseWindow = {
    from: londonDayStart(sp.from) ?? new Date(now.getTime() - 90 * 86_400_000),
    to: londonDayAfter(sp.to) ?? now,
  };
  const windowDays = Math.max(1, Math.round((win.to.getTime() - win.from.getTime()) / 86_400_000));

  const [kpis, revTrend, nvr, orderStatus, risk, currency, queues, newCust] = await Promise.all([
    pulseKpis(win),
    revenueOrdersTrend(win, grain),
    newVsReturning(win, grain),
    orderStatusMix(win),
    riskHealth(),
    storeCurrency(),
    briefingQueues(me.id),
    newCustomersKpi(win),
  ]);

  // Respect the app-wide "Show pennies" setting (Settings → Project preferences).
  const fmtMoney = (n: number) => formatCurrency(n, currency);

  // Drill-downs carry the current period to the destination where it's supported.
  const periodQs = new URLSearchParams();
  if (sp.from) periodQs.set("from", sp.from);
  if (sp.to) periodQs.set("to", sp.to);
  const periodSuffix = periodQs.toString() ? `?${periodQs.toString()}` : "";
  const analyticsHref = `/analytics${periodSuffix}`;

  /* ---- the answer ------------------------------------------------------ */

  const revenue = kpis.find((k) => k.key === "revenue");
  const returningOrders = nvr.reduce((a, r) => a + r.returning, 0);
  const newOrders = nvr.reduce((a, r) => a + r.new, 0);
  const head = briefingHeadline({
    revenueCurrent: revenue?.current ?? 0,
    revenuePrior: revenue?.prior ?? 0,
    returningOrders,
    newOrders,
    newCustomersCurrent: newCust.current,
    newCustomersPrior: newCust.prior,
    windowDays,
  });
  const gain = (revenue?.current ?? 0) - (revenue?.prior ?? 0);
  const moveClass =
    head.direction === "up" ? "text-delta-up" : head.direction === "down" ? "text-delta-down" : "text-foreground";

  const rangeLabel = `${win.from.toLocaleDateString(appLocale(), { day: "numeric", month: "short" })} – ${new Date(
    win.to.getTime() - 86_400_000,
  ).toLocaleDateString(appLocale(), { day: "numeric", month: "short" })}`;

  /* ---- data health ----------------------------------------------------- */

  const health: HealthRow[] = [
    {
      label: "WooCommerce orders",
      age: risk.lastSync ? formatRelative(risk.lastSync) : "never",
      state: freshness(risk.lastSync, 6),
    },
  ];
  const staleNote =
    health[0].state === "stale"
      ? "The last store sync is well past its window. Figures below may be a day stale."
      : undefined;

  /* ---- stats ----------------------------------------------------------- */

  const stats: Stat[] = [
    ...kpis.map<Stat>((k) => ({
      key: k.key,
      label: k.label,
      value: k.money ? fmtMoney(k.value) : formatNumber(k.value),
      pct: pctChange(k.current, k.prior),
      priorLabel: `vs ${k.money ? fmtMoney(k.prior) : formatNumber(k.prior)}`,
      spark: k.spark,
      href: analyticsHref,
    })),
    {
      key: "new-customers",
      label: "New customers",
      value: formatNumber(newCust.current),
      pct: pctChange(newCust.current, newCust.prior),
      priorLabel: `vs ${formatNumber(newCust.prior)}`,
      spark: newCust.spark,
      href: "/contacts?lifecycle=New",
    },
  ];

  /* ---- order mix ------------------------------------------------------- */

  const totalOrders = returningOrders + newOrders;
  const sourceRows: BarRow[] = [
    {
      label: "Returning",
      value: `${formatNumber(returningOrders)} · ${totalOrders ? Math.round((returningOrders / totalOrders) * 100) : 0}%`,
      pct: totalOrders ? (returningOrders / totalOrders) * 100 : 0,
      colorVar: "var(--chart-1)",
    },
    {
      label: "New",
      value: `${formatNumber(newOrders)} · ${totalOrders ? Math.round((newOrders / totalOrders) * 100) : 0}%`,
      pct: totalOrders ? (newOrders / totalOrders) * 100 : 0,
      colorVar: "var(--chart-2)",
    },
  ];
  const statusTotal = orderStatus.reduce((a, s) => a + s.value, 0);
  const STATUS_COLOR: Record<string, string> = {
    completed: "var(--chart-2)",
    processing: "var(--chart-4)",
    refunded: "var(--chart-5)",
    cancelled: "var(--chart-5)",
  };
  const statusRows: BarRow[] = orderStatus.slice(0, 4).map((s) => ({
    label: s.name.charAt(0).toUpperCase() + s.name.slice(1),
    value: `${statusTotal ? Math.round((s.value / statusTotal) * 100) : 0}%`,
    pct: statusTotal ? (s.value / statusTotal) * 100 : 0,
    colorVar: STATUS_COLOR[s.name.toLowerCase()] ?? "var(--chart-3)",
  }));

  /* ---- render ---------------------------------------------------------- */

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Pulse"
        description="Revenue is gross order value (inc. VAT + shipping), matching WooCommerce/Omnisend; customer-level spend elsewhere is ex-VAT."
      >
        <DateRangePicker label="Period" emptyLabel="Last 90 days" />
        <SyncButton type="incremental" />
      </PageHeader>

      <SyncStatus />

      {/* The page opens with a decision, not a chart. */}
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:gap-6">
        <Answer
          eyebrow={`Where the store stands · ${rangeLabel}`}
          lead={
            <>
              Revenue <span className={moveClass}>{head.movePhrase}</span> on the prior {head.windowDays} days
              {head.carriedBy ? `, ${head.carriedBy}` : ""}. {head.acquisition}
            </>
          }
          support={
            head.support ? (
              <>
                {head.direction !== "flat" && gain !== 0 ? (
                  <>Repeat purchases moved {compactMoney(Math.abs(gain), currency)} of the change. </>
                ) : null}
                {head.support}
              </>
            ) : null
          }
        />
        <div className="hidden w-px self-stretch bg-border sm:block" aria-hidden />
        <DataHealth rows={health} note={staleNote} />
      </div>

      {/* Ranked by what is at stake, not by how many rows are in each queue. */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-base font-semibold tracking-tight text-foreground">Needs you today</h2>
          <span className="text-sm text-muted-foreground">ranked by value at stake</span>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <QueueCard
            tone="risk"
            title="At risk"
            stake={fmtMoney(queues.atRisk.stake)}
            count={formatNumber(queues.atRisk.count)}
            headline="VIP accounts drifting"
            detail={
              queues.atRisk.topName && queues.atRisk.topSilentDays != null
                ? `Lifecycle at-risk on the VIP band. Longest silent: ${queues.atRisk.topName}, ${queues.atRisk.topSilentDays} days.`
                : "Lifecycle at-risk on the VIP band."
            }
            actions={[
              { label: "Open queue", href: "/contacts?lifecycle=At-Risk", primary: true },
              { label: "Push segment", href: "/segments" },
            ]}
          />
          <QueueCard
            tone="due"
            title="Due to reorder"
            stake={fmtMoney(queues.reorder.stake)}
            count={formatNumber(queues.reorder.count)}
            headline="Clinics past their cycle"
            detail={`${formatNumber(queues.reorder.overdue)} overdue, ${formatNumber(queues.reorder.dueSoon)} due soon.${
              queues.reorder.medianCycleDays ? ` Median cycle ${queues.reorder.medianCycleDays} days.` : ""
            }`}
            actions={[
              { label: "Open queue", href: "/contacts?reorder=overdue", primary: true },
              { label: "Export", href: "/contacts?reorder=overdue&export=1" },
            ]}
          />
          <QueueCard
            tone="task"
            title="Your tasks"
            stake={`${formatNumber(queues.tasks.doneToday)} of ${formatNumber(queues.tasks.total)} done`}
            count={formatNumber(queues.tasks.overdue)}
            countSuffix={queues.tasks.overdue > 0 ? "overdue" : undefined}
            headline={
              queues.tasks.dueToday > 0 ? `${formatNumber(queues.tasks.dueToday)} more due today` : "Nothing else due today"
            }
            detail={
              queues.tasks.nextTitle
                ? `Next: ${queues.tasks.nextTitle}${queues.tasks.nextWho ? ` — ${queues.tasks.nextWho}` : ""}.`
                : "No open tasks assigned to you."
            }
            // One action, not two. /tasks has never existed — tasks live on the
            // calendar — so both links 404'd, and because Next prefetches them
            // the page made two failed requests on every visit. "Add task" is
            // gone rather than repointed: a task is created from the contact it
            // belongs to, and there is no URL that opens an empty one.
            actions={[{ label: "Start the list", href: "/calendar", primary: true }]}
          />
        </div>
      </section>

      {/* Every number carries its comparison. */}
      <StatStrip stats={stats} />

      <div className="grid gap-3 lg:grid-cols-[1fr_330px]">
        <Panel
          title="Revenue, weekly"
          caption="Bars are revenue for each bucket; the line is order count over the same period."
          action={<GranularityPicker />}
        >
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
        </Panel>

        <Panel title="Where orders come from" caption={`${formatNumber(totalOrders)} orders this period`}>
          <div className="flex flex-col gap-4">
            <BarRows rows={sourceRows} />
            {statusRows.length > 0 ? (
              <>
                <div className="h-px bg-border" />
                <BarRows rows={statusRows} />
              </>
            ) : null}
          </div>
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <span className="text-sm text-muted-foreground">
          Push log, the order table and the activity feed live under{" "}
          <span className="font-medium text-foreground">Analytics</span>.
        </span>
        <Link href={analyticsHref} className="text-sm font-medium text-foreground hover:underline">
          Full analytics →
        </Link>
      </div>
    </div>
  );
}
