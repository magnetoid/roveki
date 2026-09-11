import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { getTemplate } from "@/lib/messaging/templates-store";
import { getBranding } from "@/lib/settings";
import { storeCurrency } from "@/lib/analytics/queries";
import { CampaignDesigner } from "@/components/campaigns/campaign-designer";

export const dynamic = "force-dynamic";

/**
 * Full-screen GrapesJS designer for an HTML/newsletter template. AppShell renders
 * this route chrome-free (same drag-drop editor Campaigns use). Manager+ only —
 * templates are project-shared config. Plain templates are edited inline in the
 * templates manager, so those are bounced back there.
 */
export default async function TemplateDesignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "manager")) redirect("/settings/templates");

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const template = await getTemplate(id);
  if (!template) notFound();
  if (template.format !== "html") redirect("/settings/templates");
  const [b, currency] = await Promise.all([getBranding(), storeCurrency()]);

  return (
    <CampaignDesigner
      brand={{ color: b.brandColor, logo: b.brandLogo, name: b.brandName }}
      currency={currency}
      id={template.id}
      name={template.name}
      subject={template.subject ?? ""}
      body={template.body ?? ""}
      doc={template.designDoc ?? null}
      canSaveTemplate={false}
      saveUrl={`/api/templates/${template.id}`}
      exitHref="/settings/templates"
      backLabel="Back to templates"
      testUrl={null}
      subLabel="HTML template"
    />
  );
}
