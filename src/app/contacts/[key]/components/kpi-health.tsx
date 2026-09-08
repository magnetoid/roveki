import { ProgressCircle } from "@/components/tremor/progress-circle";
import { StatCard } from "@/components/tremor/stat";
import { Card } from "@/components/ui/card";
import { formatCurrency, formatDays, formatNumber, formatRelative } from "@/lib/format";
import type { HealthScore, ProfileSummary } from "@/lib/crm/customer-profile";

const HEALTH_COLOR: Record<string, string> = {
  VIP: "text-violet-500",
  Healthy: "text-emerald-500",
  "Needs attention": "text-amber-500",
  "At risk": "text-orange-500",
  Churned: "text-rose-500",
};

export function KpiHealth({
  s,
  currency,
  health,
}: {
  s: ProfileSummary;
  currency: string;
  health: HealthScore;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-4">
      <div className="dc-stagger grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 lg:col-span-3 lg:grid-cols-4">
        <StatCard
          label="Total spend (ex-VAT)"
          value={formatCurrency(s.totalSpent, currency)}
          sub={`${formatNumber(s.paidOrdersCount)} paid orders`}
          accentClass="before:bg-blue-500"
        />
        <StatCard label="Orders" value={formatNumber(s.ordersCount)} sub="all statuses" />
        <StatCard label="Avg order (ex-VAT)" value={formatCurrency(s.aov, currency)} />
        <StatCard
          label="Recency"
          value={formatDays(s.recencyDays)}
          sub={s.lastOrderAt ? `last ${formatRelative(s.lastOrderAt)}` : undefined}
        />
      </div>
      <Card className="flex flex-col items-center justify-center gap-2 py-4">
        <ProgressCircle value={health.score} colorClass={HEALTH_COLOR[health.status]}>
          <span className="text-xl font-semibold tabular-nums">{health.score}</span>
        </ProgressCircle>
        <div className="text-center">
          <div className={`text-sm font-medium ${HEALTH_COLOR[health.status]}`}>{health.status}</div>
          <div className="text-xs text-muted-foreground">Health score</div>
        </div>
      </Card>
    </div>
  );
}
