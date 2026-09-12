import { requirePageUser } from "@/lib/session";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { PageHeader } from "@/components/page-header";
import { ProjectPreferencesForm } from "@/components/settings/project-preferences-form";

export const dynamic = "force-dynamic";

export default async function ProjectPreferencesPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage project preferences.
      </div>
    );
  }

  const prefs = await getProjectPreferences();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Project preferences"
        description="Organisation identity, regional and format settings, fiscal year and business hours — applied across the CRM."
      />
      <ProjectPreferencesForm initial={prefs} />
    </div>
  );
}
