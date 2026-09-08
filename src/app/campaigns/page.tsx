import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { isOmnisendConfigured } from "@/lib/settings";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/tremor/stat";
import { CampaignsList } from "@/components/campaigns/campaigns-list";
import { CampaignsPanel } from "@/components/connections/campaigns-panel";
import { listCampaigns, campaignKpis } from "@/lib/campaigns/store";
import { attributionKpis, attributionForCampaigns } from "@/lib/messaging/attribution";
import { getRecentCampaigns } from "@/lib/omnisend/campaigns-read";
import { storeCurrency } from "@/lib/analytics/queries";
import { getBranding } from "@/lib/settings";
import { themedStarters } from "@/lib/campaigns/email-theme";
import { formatCurrency, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function CampaignsPage() {
  if (!(await isPluginEnabled("campaigns"))) return <PluginDisabled title="Campaigns" name="Campaigns" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Campaigns" min="sales" />;

  const [campaigns, kpis, revenueKpis, currency, omnisendOn, branding] = await Promise.all([
    listCampaigns(),
    campaignKpis(),
    attributionKpis(),
    storeCurrency(),
    isOmnisendConfigured(),
    getBranding(),
  ]);
  const starters = themedStarters({ color: branding.brandColor, logo: branding.brandLogo, name: branding.brandName });
  // Revenue chips for finished email campaigns (one grouped query).
  const revenueIds = campaigns.filter((c) => c.channel === "email" && ["sent", "partial"].includes(c.status)).map((c) => c.id);
  const revenueMap = await attributionForCampaigns(revenueIds);
  const revenueByCampaign = Object.fromEntries(
    [...revenueMap].map(([cid, t]) => [cid, { revenue: t.revenue, orders: t.orders }]),
  ) as Record<number, { revenue: string; orders: number }>;
  // Omnisend account stats are a nice companion here, but strictly optional.
  const omnisend = omnisendOn ? await getRecentCampaigns().catch(() => null) : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Campaigns" />

      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Messages sent" value={formatNumber(kpis.sent30d)} sub="last 30 days" accentClass="before:bg-emerald-500" />
        <StatCard label="Scheduled / sending" value={kpis.scheduled} accentClass="before:bg-sky-500" />
        <StatCard
          label="Failed sends"
          value={formatNumber(kpis.failed30d)}
          sub="last 30 days"
          dotClass={kpis.failed30d > 0 ? "bg-red-500" : "bg-emerald-500"}
        />
        <StatCard
          label="Attributed revenue"
          value={formatCurrency(revenueKpis.revenue30d, currency)}
          sub={`${formatNumber(revenueKpis.orders30d)} orders · last 30 days`}
          accentClass="before:bg-violet-500"
        />
      </div>

      <CampaignsList campaigns={campaigns} starters={starters} revenueByCampaign={revenueByCampaign} />

      {omnisend ? (
        <CampaignsPanel
          campaigns={omnisend.campaigns}
          totals={omnisend.totals}
          syncedAt={omnisend.syncedAt}
          currency={currency}
        />
      ) : null}
    </div>
  );
}
