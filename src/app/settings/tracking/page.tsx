import { headers } from "next/headers";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { TrackingManager } from "@/components/settings/tracking-manager";
import { TrackSignatureToggle } from "@/components/settings/track-signature-toggle";
import { listPopups, trackingStats } from "@/lib/crm/tracking";
import { chatWidgetKey, publicBaseUrl, getTrackRequireSignature, getWordpressPushSecret } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

export default async function TrackingPage() {
  if (!(await isPluginEnabled("tracking"))) return <PluginDisabled title="Tracking & popups" name="Tracking & popups" />;
  const me = await requirePageUser();
  if ((me.role !== "admin" && me.role !== "manager")) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Website tracking is managed by admins and managers.
      </div>
    );
  }

  const [popups, stats, key, requireSig, pushSecret] = await Promise.all([
    listPopups(),
    trackingStats(),
    chatWidgetKey(),
    getTrackRequireSignature(),
    getWordpressPushSecret(),
  ]);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const base = (await publicBaseUrl()) || (host ? `${proto}://${host}` : "");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website tracking & popups"
        description="Capture on-site behaviour (page views, add-to-cart, checkout) and run popups — identified visitors link to their CRM contact, with activity shown on their profile."
      />
      {me.role === "admin" ? <TrackSignatureToggle initial={requireSig} paired={Boolean(pushSecret)} /> : null}
      <TrackingManager
        base={base}
        widgetKey={key}
        stats={stats}
        initialPopups={popups.map((p) => ({
          id: p.id,
          name: p.name,
          enabled: p.enabled,
          trigger: p.trigger,
          triggerValue: p.triggerValue != null ? Number(p.triggerValue) : null,
          title: p.title,
          body: p.body,
          ctaText: p.ctaText,
          ctaUrl: p.ctaUrl,
        }))}
      />
    </div>
  );
}
