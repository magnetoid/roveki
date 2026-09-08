import { notFound } from "next/navigation";
import { getAutomation, listPendingActions, listEnrollments } from "@/lib/automation/store";
import { getStepStats } from "@/lib/automation/stats";
import { attributionForAutomation } from "@/lib/messaging/attribution";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { listSegments } from "@/lib/segments/service";
import { listTemplates } from "@/lib/messaging/templates-store";
import { BuilderShell } from "@/components/automation/builder-shell";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import type { NodeStats } from "@/components/automation/nodes";

export const dynamic = "force-dynamic";

/** Full-screen automation canvas builder. The app-shell keeps its top bar and
 * hides the sidebar for /automation/[id]/build (builderChrome); guards run here. */
export default async function AutomationBuildPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("automation"))) return <PluginDisabled title="Automation" name="Automation" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Automation" min="sales" />;
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();

  const automation = await getAutomation(id);
  if (!automation) notFound();

  const [templates, stats, segments, approvals, enrollments, attribution, prefs] = await Promise.all([
    listTemplates("all"),
    getStepStats(id),
    listSegments(),
    listPendingActions(id),
    listEnrollments(id),
    attributionForAutomation(id),
    getProjectPreferences(),
  ]);

  const statsByNode: Record<string, NodeStats> = {};
  for (const s of stats.steps) {
    if (s.nodeId) {
      statsByNode[s.nodeId] = {
        sent: s.sent,
        failed: s.failed,
        skipped: s.skipped,
        pendingApproval: s.pendingApproval,
        waitingHere: s.waitingHere,
        branchA: s.branchA,
        branchB: s.branchB,
        opened: s.opened,
        clicked: s.clicked,
      };
    }
  }

  return (
    <BuilderShell
      automation={automation}
      templates={templates}
      segments={segments.map((s) => ({ id: s.id, name: s.name, mode: s.mode }))}
      approvals={approvals}
      enrollments={enrollments}
      stats={statsByNode}
      totals={stats.totals}
      attribution={attribution}
      currency={prefs.currency}
      locked={stats.totals.active > 0}
    />
  );
}
