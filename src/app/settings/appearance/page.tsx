import { requirePageUser } from "@/lib/session";
import { getUserPreferences } from "@/lib/crm/preferences";
import { PageHeader } from "@/components/page-header";
import { AppearanceSettings } from "@/components/settings/appearance-settings";

export const dynamic = "force-dynamic";

export default async function AppearancePage() {
  const me = await requirePageUser();
  const prefs = await getUserPreferences(me.id);

  return (
    <div>
      <PageHeader title="Appearance" description="Theme, font, text size and table density — they apply only to your account." />
      <div className="grid max-w-2xl gap-4">
        <AppearanceSettings initial={prefs} />
      </div>
    </div>
  );
}
