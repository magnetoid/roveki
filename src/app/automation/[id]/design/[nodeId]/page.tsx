import { notFound } from "next/navigation";
import { getAutomation, getStepDesign } from "@/lib/automation/store";
import { CampaignDesigner } from "@/components/campaigns/campaign-designer";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { getBranding } from "@/lib/settings";
import { storeCurrency } from "@/lib/analytics/queries";

export const dynamic = "force-dynamic";

/**
 * Full-screen GrapesJS email designer for ONE automation send step (the same
 * designer campaigns and templates use). Chrome-free route (app-shell bypass).
 * Content edits are allowed even while the flow is live — the API's content
 * lane patches only this node's subject/body, never the structure the
 * append-only lock protects.
 */
export default async function AutomationStepDesignPage({
  params,
}: {
  params: Promise<{ id: string; nodeId: string }>;
}) {
  if (!(await isPluginEnabled("automation"))) return <PluginDisabled title="Automation" name="Automation" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Automation" min="sales" />;
  const p = await params;
  const id = Number(p.id);
  const nodeId = decodeURIComponent(p.nodeId);
  if (!Number.isFinite(id) || !nodeId) notFound();

  const automation = await getAutomation(id);
  if (!automation) notFound();
  const node = automation.canvas?.nodes.find((n) => n.id === nodeId);
  const step = node?.step;
  // Only saved email send steps get the designer (SMS/WhatsApp have no HTML).
  if (!node || !step || step.kind !== "send_message" || step.channel !== "email") notFound();

  const [design, b, currency] = await Promise.all([getStepDesign(id, nodeId), getBranding(), storeCurrency()]);

  return (
    <CampaignDesigner
      id={automation.id}
      name={automation.name}
      subject={step.subject ?? ""}
      body={step.body ?? ""}
      doc={design?.designDoc ?? null}
      canSaveTemplate={atLeastRole(me.role, "manager")}
      saveUrl={`/api/automations/${id}/design/${encodeURIComponent(nodeId)}`}
      exitHref={`/automation/${id}/build`}
      backLabel="Back to flow"
      testUrl={`/api/automations/${id}/design/${encodeURIComponent(nodeId)}/test`}
      subLabel="Automation email"
      brand={{ color: b.brandColor, logo: b.brandLogo, name: b.brandName }}
      currency={currency}
    />
  );
}
