import { requirePageUser } from "@/lib/session";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { PageHeader } from "@/components/page-header";
import { LivePresence } from "@/components/live/live-presence";
import { liveSnapshot } from "@/lib/crm/live-context";

export const dynamic = "force-dynamic";

/**
 * Live — who is on the store right now, and why any of them is worth
 * interrupting your morning for.
 *
 * The board itself is a client island (the narrated count is the live number,
 * so it has to re-read presence on its own interval), but the FIRST snapshot is
 * fetched here on the server: the RSC payload then carries real rows, the page
 * paints an answer rather than a spinner, and a viewer with JavaScript still
 * loading sees the truth as of page load rather than "Checking who's online…".
 */
export default async function LivePage() {
  await requirePageUser();
  if (!(await isPluginEnabled("tracking"))) return <PluginDisabled title="Live" name="On-site tracking" />;
  const initial = await liveSnapshot();
  return (
    <div className="space-y-6">
      <PageHeader title="Live" />
      <LivePresence initial={initial} />
    </div>
  );
}
