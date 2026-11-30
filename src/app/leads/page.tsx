import Link from "next/link";
import { FlaskConicalIcon, KeyRoundIcon } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { LeadFinder } from "@/components/leadfinder/lead-finder";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { listProspects, prospectStatusByPlaceIds } from "@/lib/growth/prospects";
import { listSearches } from "@/lib/leadfinder/searches";
import { matchPlacesToCustomers } from "@/lib/growth/prospect-match";
import { getLeadFinderConfig } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function LeadsPage() {
  if (!(await isPluginEnabled("leadfinder"))) return <PluginDisabled title="Lead Finder" name="Lead Finder" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Lead Finder" min="sales" />;

  const [prospects, config, searches] = await Promise.all([
    listProspects(),
    getLeadFinderConfig(),
    listSearches(),
  ]);
  const allPlaces = searches.flatMap((s) => s.results);
  const [matches, saved] = await Promise.all([
    matchPlacesToCustomers(allPlaces),
    prospectStatusByPlaceIds(allPlaces.map((p) => p.placeId)),
  ]);

  return (
    <div>
      <PageHeader
        title="Lead Finder"
        description="Find new business on the map, enrich with contact details, and import as contacts."
      />

      {config.demo ? (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
          <FlaskConicalIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-medium text-amber-900 dark:text-amber-200">Demo mode — showing sample data</div>
            <p className="mt-0.5 text-amber-800/90 dark:text-amber-300/90">
              The Google Maps key is set to <code className="rounded bg-amber-500/15 px-1">demo</code>, so search and
              enrichment (website · Hunter · Companies House) return realistic sample clinics — no live API calls or
              billing. Replace it with a real key in{" "}
              <Link href="/admin/plugins/leadfinder" className="font-medium underline">
                Super Admin → Plugins → Lead Finder
              </Link>{" "}
              for live results.
            </p>
          </div>
        </div>
      ) : !config.configured ? (
        <div className="mb-4 flex items-start gap-3 rounded-xl border bg-card p-4 text-sm">
          <KeyRoundIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div>
            <div className="font-medium">Add a Google Maps API key to start searching</div>
            <p className="mt-0.5 text-muted-foreground">
              Searches run against Google Places and need an API key. Set one up in{" "}
              <Link href="/admin/plugins/leadfinder" className="text-primary hover:underline">
                Super Admin → Plugins → Lead Finder
              </Link>
              , or enter <code className="rounded bg-muted px-1">demo</code> to preview with sample data.
            </p>
          </div>
        </div>
      ) : null}

      <LeadFinder
        initialProspects={prospects}
        initialSearches={searches}
        initialMatches={matches}
        initialSaved={saved}
      />
    </div>
  );
}
