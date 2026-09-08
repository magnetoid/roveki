import { requirePageUser } from "@/lib/session";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { PageHeader } from "@/components/page-header";
import { LivePresence } from "@/components/live/live-presence";

export const dynamic = "force-dynamic";

export default async function LivePage() {
  await requirePageUser();
  if (!(await isPluginEnabled("tracking"))) return <PluginDisabled title="Live" name="On-site tracking" />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Live"
        description="Who's on your store right now and what they're looking at — identified visitors are matched to their CRM contact."
      />
      <LivePresence />
    </div>
  );
}
