import { requirePageUser } from "@/lib/session";
import { getUserPreferences } from "@/lib/crm/preferences";
import { PageHeader } from "@/components/page-header";
import { PreferencesForm } from "@/components/settings/preferences-form";
import { PushOptIn } from "@/components/settings/push-opt-in";

export const dynamic = "force-dynamic";

export default async function PreferencesPage() {
  const me = await requirePageUser();
  const prefs = await getUserPreferences(me.id);

  return (
    <div>
      <PageHeader title="Preferences" description="Choose your defaults — landing page, list page sizes and other day-to-day behaviour. These apply only to your account." />
      <div className="space-y-6">
        <PushOptIn />
        <PreferencesForm initial={prefs} />
      </div>
    </div>
  );
}
