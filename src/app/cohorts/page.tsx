import { listCohorts, storeCurrency } from "@/lib/analytics/queries";
import { requireCommerceUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { DateRangePicker } from "@/components/date-range-picker";
import { PrintButton } from "@/components/print-button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { MetricHint } from "@/components/metric-hint";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

function RateCell({ repeat, size }: { repeat: number; size: number }) {
  const rate = size > 0 ? repeat / size : 0;
  // Green intensity scales with retention rate.
  const bg = `color-mix(in oklch, var(--color-emerald-600) ${Math.round(rate * 100)}%, transparent)`;
  return (
    <TableCell className="text-right tabular-nums" style={{ backgroundColor: bg }}>
      {size > 0 ? formatPercent(rate) : "—"}
    </TableCell>
  );
}

export default async function CohortsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await isPluginEnabled("commerce"))) return <PluginDisabled title="Cohorts" name="Commerce analytics" />;
  const me = await requireCommerceUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Cohorts" min="manager" />;
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const [cohorts, currency] = await Promise.all([
    listCohorts({ from: get("from"), to: get("to") }),
    storeCurrency(),
  ]);

  return (
    <div>
      <PageHeader
        title="Cohorts"
        description="See how each month's new customers come back to buy — repeat-order rates at 30 / 60 / 90 / 180 days. Revenue is ex-VAT, lifetime to date."
      >
        <DateRangePicker label="Cohort month" />
        <PrintButton title="Cohorts" />
      </PageHeader>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead><MetricHint label="Cohort (first order)" help={METRIC_HELP.cohort} /></TableHead>
              <TableHead className="text-right"><MetricHint label="Customers" help={METRIC_HELP.cohortSize} /></TableHead>
              <TableHead className="text-right"><MetricHint label="Revenue (ex-VAT)" help={METRIC_HELP.cohortRevenue} /></TableHead>
              <TableHead className="text-right"><MetricHint label="30d" help={METRIC_HELP.repeatWindow} /></TableHead>
              <TableHead className="text-right"><MetricHint label="60d" help={METRIC_HELP.repeatWindow} /></TableHead>
              <TableHead className="text-right"><MetricHint label="90d" help={METRIC_HELP.repeatWindow} /></TableHead>
              <TableHead className="text-right"><MetricHint label="180d" help={METRIC_HELP.repeatWindow} /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cohorts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  No cohort data yet. Sync your store and recompute analytics.
                </TableCell>
              </TableRow>
            ) : (
              cohorts.map((c) => (
                <TableRow key={c.cohortMonth}>
                  <TableCell className="font-medium">{c.cohortMonth}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(c.cohortSize)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(c.revenue, currency)}</TableCell>
                  <RateCell repeat={c.repeat30} size={c.cohortSize} />
                  <RateCell repeat={c.repeat60} size={c.cohortSize} />
                  <RateCell repeat={c.repeat90} size={c.cohortSize} />
                  <RateCell repeat={c.repeat180} size={c.cohortSize} />
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
