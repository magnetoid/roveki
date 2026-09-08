import { listBoardDeals } from "@/lib/crm/deals";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";
import { listUsers } from "@/lib/auth/users";
import { storeCurrency } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { RiShakeHandsLine } from "@/lib/icons/remix-shim";
import { PipelineBoard } from "@/components/pipeline/pipeline-board";
import { DealsViewToggle } from "@/components/deals/deals-view-toggle";
import { NewDealDialog } from "@/components/deals/new-deal-dialog";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  if (!(await isPluginEnabled("deals"))) return <PluginDisabled title="Pipeline" name="Deals & pipeline" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Pipeline" min="sales" />;
  const [deals, currency, users] = await Promise.all([listBoardDeals(), storeCurrency(), listUsers()]);
  const owners = users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name, email: u.email }));

  const open = deals.filter((d) => d.stage !== "converted" && d.stage !== "lost").length;
  const won = deals.filter((d) => d.stage === "converted").length;
  // Resolve "now" once on the server and pass it down so the board's overdue flags
  // are deterministic across SSR + hydration (no render-time Date.now in the client).
  const nowMs = new Date().getTime();

  return (
    <div>
      <PageHeader
        title="Pipeline"
        description={`Track every sales opportunity by stage — ${open} open · ${won} converted. The weighted forecast multiplies each deal's value by its stage win-probability. Click a deal for full details and to move it along; create deals from a customer profile.`}
      >
        <DealsViewToggle />
        <NewDealDialog users={owners} defaultOwnerId={me.id} />
      </PageHeader>
      {deals.length === 0 ? (
        <EmptyState
          icon={RiShakeHandsLine}
          title="No opportunities yet"
          description="Use the New deal button above, or open a customer profile and add a deal to start the pipeline."
        />
      ) : (
        <PipelineBoard deals={deals} currency={currency} nowMs={nowMs} />
      )}
    </div>
  );
}
