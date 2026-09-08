import { requirePageUser } from "@/lib/session";
import { getUserPreferences } from "@/lib/crm/preferences";
import { PushOptIn } from "@/components/settings/push-opt-in";
import { NotificationsSettings } from "@/components/settings/notifications-settings";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const me = await requirePageUser();
  const prefs = await getUserPreferences(me.id);

  return (
    <div className="space-y-6">
      <PushOptIn />
      <NotificationsSettings initial={prefs} />
    </div>
  );
}
