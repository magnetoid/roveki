import Link from "next/link";
import { RiShieldCheckLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { credentialsStatus } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { CredentialsForm } from "@/components/settings/credentials-form";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function ApiKeysPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage API keys.
      </div>
    );
  }

  const creds = await credentialsStatus();
  return (
    <div className="space-y-6">
      <PageHeader
        title="API keys"
        description="Manage credentials for every external API the CRM connects to — stored securely in the database, and never shown back once saved."
      >
        <Button variant="outline" render={<Link href="/settings/connectors" />}>
          <RiShieldCheckLine /> Validate on Connections
        </Button>
      </PageHeader>
      <CredentialsForm initial={creds} />
    </div>
  );
}
