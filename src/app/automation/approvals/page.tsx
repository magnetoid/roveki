import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { listPendingActions } from "@/lib/automation/store";
import { ApprovalsPanel } from "@/components/automation/approvals-panel";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";

export const dynamic = "force-dynamic";

export default async function AutomationApprovalsPage() {
  if (!(await isPluginEnabled("automation"))) return <PluginDisabled title="Approvals" name="Automation" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Approvals" min="sales" />;
  const approvals = await listPendingActions();

  return (
    <div className="space-y-5">
      <Link href="/automation" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Automations
      </Link>
      <PageHeader title="Approvals" description="Messages drafted by automations, waiting for a human to approve, edit or skip before they send." />
      <ApprovalsPanel actions={approvals} />
    </div>
  );
}
