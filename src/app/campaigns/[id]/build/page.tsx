import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { listSegments } from "@/lib/segments/service";
import { listTemplates } from "@/lib/messaging/templates-store";
import { isEmailConfigured } from "@/lib/messaging";
import { isTwilioConfigured, getBranding } from "@/lib/settings";
import { getAttributionWindowDays } from "@/lib/settings/behavior";
import { publicBaseUrl } from "@/lib/settings/branding";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { getCampaign } from "@/lib/campaigns/store";
import { CampaignBuilder } from "@/components/campaigns/campaign-builder";
import { createBookRenderer } from "@/lib/dynamic-newsletters/context";

export const dynamic = "force-dynamic";

/** Full-screen campaign wizard — a stepper (Audience → Channel → Subject →
 * Content → Review & send) with per-step gates that mirror validateForSend, so
 * Send only unlocks when every step is green. Only drafts are editable;
 * anything already scheduled/sent redirects to the detail page. The app-shell
 * keeps its top bar and hides the sidebar for /campaigns/{id}/build. */
export default async function CampaignBuildPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("campaigns"))) return <PluginDisabled title="Campaigns" name="Campaigns" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Campaigns" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();

  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  if (campaign.status !== "draft") redirect(`/campaigns/${id}`);

  const [segments, templates, emailOk, twilioOk, branding, aiOn, attributionWindowDays, baseUrl, source, bookPreviewVars] =
    await Promise.all([
      listSegments(),
      listTemplates("all"),
      isEmailConfigured(),
      isTwilioConfigured(),
      getBranding(),
      aiConfigured(),
      // Both read the settings blob on the server: the wizard's Send plan states
      // the attribution window and warns when there is no public URL, and
      // neither is worth another client fetch from a 340px rail.
      getAttributionWindowDays(),
      publicBaseUrl(),
      // Resend drafts get the original's subject so the wizard can nudge for a
      // fresh angle when it's unchanged.
      campaign.audienceKind === "non_openers" && campaign.sourceCampaignId
        ? getCampaign(campaign.sourceCampaignId)
        : Promise.resolve(null),
      // {} unless the body has a books block (no DB work then).
      createBookRenderer(campaign)(null),
    ]);

  return (
    <CampaignBuilder
      campaign={campaign}
      segments={segments.map((s) => ({ id: s.id, name: s.name, memberCount: s.memberCount, mode: s.mode }))}
      templates={templates
        .filter((t) => t.enabled)
        .map((t) => ({ id: t.id, name: t.name, channel: t.channel, subject: t.subject, body: t.body }))}
      channelReady={{ email: emailOk, sms: twilioOk, whatsapp: twilioOk }}
      canSend={atLeastRole(me.role, "manager")}
      fromName={branding.brandName ?? "Your company"}
      aiOn={aiOn}
      attributionWindowDays={attributionWindowDays}
      hasPublicUrl={Boolean(baseUrl)}
      sourceSubject={source?.subject ?? null}
      bookPreviewVars={bookPreviewVars}
    />
  );
}
