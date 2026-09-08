import { headers } from "next/headers";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { PushManager } from "@/components/settings/push-manager";
import { getPushConfig, publicBaseUrl } from "@/lib/settings";
import { pushStats, recentPushSends } from "@/lib/push";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

export default async function PushPage() {
  if (!(await isPluginEnabled("webpush"))) return <PluginDisabled title="Web Push" name="Web Push" />;
  const me = await requirePageUser();
  if ((me.role !== "admin" && me.role !== "manager")) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Push notifications are managed by admins and managers.
      </div>
    );
  }

  const cfg = await getPushConfig();
  const [stats, recent] = await Promise.all([pushStats(), recentPushSends(8)]);

  // Real origin for the install snippet (configured public URL wins, else the request host).
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const base = (await publicBaseUrl()) || (host ? `${proto}://${host}` : "");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Web Push notifications"
        description="Send browser push notifications to people who opt in on your site — restock alerts, offers and announcements. Self-hosted via VAPID; your subscribers stay in your database."
      />
      <PushManager
        configured={cfg.configured}
        publicKey={cfg.publicKey}
        subject={cfg.subject}
        base={base}
        isAdmin={me.role === "admin"}
        stats={stats}
        recent={recent.map((r) => ({
          id: r.id,
          title: r.title,
          target: r.target,
          sent: r.sent,
          failed: r.failed,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
        }))}
      />
    </div>
  );
}
