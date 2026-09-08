import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { credentialsStatus } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginToggle } from "@/components/admin/plugin-toggle";
import { LeadFinderPluginForm } from "@/components/admin/leadfinder-plugin-form";

export const dynamic = "force-dynamic";

export default async function LeadFinderPluginPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [status, enabled] = await Promise.all([credentialsStatus(), isPluginEnabled("leadfinder")]);
  const addOns = [status.hunterApiKey ? "Hunter.io" : null, status.companiesHouseApiKey ? "Companies House" : null]
    .filter(Boolean)
    .join(" + ");

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Lead Finder
            {enabled ? (
              <Badge variant="outline" className="border-emerald-500 text-[10px] text-emerald-600">on</Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">off</Badge>
            )}
          </span>
        }
        description={<Link href="/admin/plugins" className="hover:underline">← All plugins</Link>}
      >
        <PluginToggle id="leadfinder" enabled={enabled} label="Lead Finder" />
      </PageHeader>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <span className="text-muted-foreground">Sales · </span>
        {status.leadFinderConfigured ? (
          <span className="font-medium text-emerald-600">
            Configured{addOns ? ` · ${addOns} enrichment` : ""}
          </span>
        ) : (
          <span className="font-medium text-amber-600">
            Not configured yet — add a Google Maps API key to search for leads.
          </span>
        )}
        {!enabled ? <span className="text-muted-foreground"> · plugin is off</span> : null}
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <p className="text-muted-foreground">
          Search Google Maps/Places for businesses by trade + location, enrich with emails from their website,
          Hunter.io and Companies House, and import them as CRM contacts.
        </p>
      </div>

      <div className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">API keys</h2>
        <LeadFinderPluginForm
          googleMask={status.googleMapsApiKey}
          hunterMask={status.hunterApiKey}
          companiesHouseMask={status.companiesHouseApiKey}
        />
      </div>
    </div>
  );
}
