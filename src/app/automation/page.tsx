import { PageHeader } from "@/components/page-header";
import { listAutomations } from "@/lib/automation/store";
import { getAutomationOverview } from "@/lib/automation/stats";
import { AutomationsList } from "@/components/automation/automations-list";
import { StatCard } from "@/components/tremor/stat";
import { ChartCard } from "@/components/tremor/chart-card";
import { BarChart } from "@/components/tremor/bar-chart";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { appLocale } from "@/lib/format";

export const dynamic = "force-dynamic";

/** "2026-07-01" → "1 Jul" for compact x-axis labels. */
function shortDay(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return new Intl.DateTimeFormat(appLocale(), { day: "numeric", month: "short" }).format(d);
}

export default async function AutomationPage() {
  if (!(await isPluginEnabled("automation"))) return <PluginDisabled title="Automation" name="Automation" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Automation" min="sales" />;
  const [automations, overview] = await Promise.all([listAutomations(), getAutomationOverview()]);
  const sendsByDay = overview.sendsByDay.map((d) => ({ day: shortDay(d.date), sent: d.sent, failed: d.failed }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Automation"
        description="Trigger-driven campaign sequences. Each automation enrols matching customers and walks them through ordered steps — messages, waits, conditions, tags and tasks."
      />

      <div className="dc-stagger grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Active flows"
          value={overview.activeCount}
          sub={`of ${overview.totalAutomations} total`}
          accentClass="before:bg-emerald-500"
        />
        <StatCard label="Enrolled" value={overview.totalEnrolled} sub="all-time enrollments" accentClass="before:bg-blue-500" />
        <StatCard
          label="Pending approvals"
          value={overview.pendingApprovals}
          sub={overview.pendingApprovals > 0 ? "review queue" : "queue is clear"}
          dotClass={overview.pendingApprovals > 0 ? "bg-amber-500" : undefined}
          accentClass="before:bg-amber-500"
          href={overview.pendingApprovals > 0 ? "/automation/approvals" : undefined}
        />
        <StatCard label="Sends 7d" value={overview.sends7d} sub="messages delivered" accentClass="before:bg-violet-500" />
        <StatCard
          label="Completion rate"
          value={overview.completionRate == null ? "—" : `${Math.round(overview.completionRate * 100)}%`}
          sub="enrollments completed"
          accentClass="before:bg-sky-500"
        />
      </div>

      <ChartCard title="Sends — last 30 days" subtitle="Automation messages that went out (or failed) each day">
        <BarChart
          data={sendsByDay}
          index="day"
          series={[
            { key: "sent", name: "Sent" },
            { key: "failed", name: "Failed", color: "var(--chart-5)" },
          ]}
          stacked
          height={200}
        />
      </ChartCard>

      <AutomationsList automations={automations} pendingCount={overview.pendingApprovals} stats={overview.perAutomation} />
    </div>
  );
}
