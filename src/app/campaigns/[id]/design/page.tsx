import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { getCampaign } from "@/lib/campaigns/store";
import { getBranding, getDynamicNewsletterSettings } from "@/lib/settings";
import { storeCurrency } from "@/lib/analytics/queries";
import { CampaignDesigner } from "@/components/campaigns/campaign-designer";
import { loadPickCandidates } from "@/lib/dynamic-newsletters/candidates";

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
  // The books block's saved picks, as the rail lists them. Loaded even while
  // the Dynamic newsletters plugin is off: a design that already has the block
  // must keep saving its tokens; only the palette tile is hidden.
  const [b, currency, booksOn, bookPicks] = await Promise.all([
    getBranding(),
    storeCurrency(),
    isPluginEnabled("dynamic-newsletters"),
    getDynamicNewsletterSettings().then((s) =>
      loadPickCandidates(campaign.bookPicks?.productIds ?? [], s.shopLinkPattern),
    ),
  ]);

  // Go back where you came from. The designer has two entrances — the wizard's
  // Content step and the detail page's "Design email" — and Exit used to land
  // on the detail page from both, so opening it mid-wizard silently dropped you
  // out of the flow. Mapped through a fixed allow-list rather than reflected:
  // this value becomes an href, and an attacker-supplied one is an open redirect.
  // The LABEL comes off the same allow-list, for the same reason: it names the
  // place the link goes, so deriving it from the raw `from` would describe a
  // destination the href does not actually have.
  const from = (await searchParams).from;
  const fromWizard = from === "build";
  const exitHref = fromWizard ? `/campaigns/${campaign.id}/build` : `/campaigns/${campaign.id}`;
  const backLabel = fromWizard ? "Back to wizard" : "Back to campaign";

  return (
    <CampaignDesigner
      id={campaign.id}
      exitHref={exitHref}
      backLabel={backLabel}
      name={campaign.name}
      subject={campaign.subject ?? ""}
      body={campaign.body ?? ""}
      doc={campaign.designDoc ?? null}
      canSaveTemplate={atLeastRole(me.role, "manager")}
      subLabel="Email design"
      // greenFor(draft).content on the email channel, evaluated against the row
      // the send path will read. Passing it at all is what turns the rail's
      // send-readiness note on — the template and automation designers have no
      // wizard step to report, so they leave it undefined.
      contentSaved={(campaign.body ?? "").trim().length > 0}
      brand={{ color: b.brandColor, logo: b.brandLogo, name: b.brandName }}
      currency={currency}
      bookBlock={{ enabled: booksOn, picks: bookPicks, showPrices: campaign.bookPicks?.showPrices ?? true }}
    />
  );
}
