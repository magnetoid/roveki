import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { getWhiteLabelDomain, publicAppUrl, publicBaseUrl } from "@/lib/settings";
import { DomainForm } from "@/components/settings/domain-form";

export const dynamic = "force-dynamic";

export default async function DomainSettingsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage the domain.
      </div>
    );
  }
  const [domain, effective] = await Promise.all([getWhiteLabelDomain(), publicBaseUrl()]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Domain"
        description="Serve your storefront scripts, the plugin download and all tracking from your own domain, so the default project domain never appears on your site."
      />
      <DomainForm initialDomain={domain} fallback={publicAppUrl()} initialEffective={effective} />
    </div>
  );
}
