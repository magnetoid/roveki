import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { getCampaign } from "@/lib/campaigns/store";
import { getBranding } from "@/lib/settings";
import { storeCurrency } from "@/lib/analytics/queries";
import { CampaignDesigner } from "@/components/campaigns/campaign-designer";

export const dynamic = "force-dynamic";

/**
 * Full-screen GrapesJS email designer for a draft campaign. AppShell renders this
 * route chrome-free (no sidebar/header) so the designer owns the viewport.
 * Editable only while the campaign is a draft — content is snapshotted at schedule
 * time — and only for the email channel (SMS/WhatsApp don't use HTML).
 */
export default async function CampaignDesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await isPluginEnabled("campaigns"))) return <PluginDisabled title="Campaigns" name="Campaigns" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Campaigns" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  // Only a draft's content is editable; the designer is email-only.
  if (campaign.status !== "draft" || campaign.channel !== "email") redirect(`/campaigns/${id}`);
  const [b, currency] = await Promise.all([getBranding(), storeCurrency()]);

  // Go back where you came from. The designer has two entrances — the wizard's
  // Content step and the detail page's "Design email" — and Exit used to land
  // on the detail page from both, so opening it mid-wizard silently dropped you
  // out of the flow. Mapped through a fixed allow-list rather than reflected:
  // this value becomes an href, and an attacker-supplied one is an open redirect.
  const from = (await searchParams).from;
  const exitHref = from === "build" ? `/campaigns/${campaign.id}/build` : `/campaigns/${campaign.id}`;

  return (
    <CampaignDesigner
      id={campaign.id}
      exitHref={exitHref}
      name={campaign.name}
      subject={campaign.subject ?? ""}
      body={campaign.body ?? ""}
      doc={campaign.designDoc ?? null}
      canSaveTemplate={atLeastRole(me.role, "manager")}
      brand={{ color: b.brandColor, logo: b.brandLogo, name: b.brandName }}
      currency={currency}
    />
  );
}
