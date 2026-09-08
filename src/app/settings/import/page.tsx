import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ImportCustomersDialog } from "@/components/customers/import-customers-dialog";
import { CostImporter } from "@/components/costs/cost-importer";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/** The single home for every bulk import in the app (§data). */
export default async function ImportPage() {
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Import" min="manager" />;
  const isAdmin = me.role === "admin";
  const leadfinderOn = await isPluginEnabled("leadfinder");

  return (
    <div>
      <PageHeader
        title="Import"
        description="Bring data into the CRM from CSV. Imports are limited to managers and admins."
      />
      <div className="grid max-w-2xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Contacts</CardTitle>
            <CardDescription>
              Upload a CSV of contacts (header: <code className="font-mono text-xs">email,firstName,lastName,phone,company</code>).
              Existing contacts are left untouched; invalid rows are skipped.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ImportCustomersDialog />
          </CardContent>
        </Card>

        {isAdmin ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Product costs</CardTitle>
              <CardDescription>
                Upload a CSV of product costs to compute margins (header:{" "}
                <code className="font-mono text-xs">product_id,unit_cost</code> or SKU-based).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CostImporter />
            </CardContent>
          </Card>
        ) : null}

        {leadfinderOn ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Prospects</CardTitle>
              <CardDescription>Import prospects as contacts from the Lead Finder, one at a time from a search.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" size="sm" render={<Link href="/leads" />}>
                Open Lead Finder
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
