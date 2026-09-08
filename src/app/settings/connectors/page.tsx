import { requirePageUser } from "@/lib/session";
import { listConnectorViews } from "@/lib/connectors/registry";
import { PageHeader } from "@/components/page-header";
import { ConnectorsGrid } from "@/components/connectors/connectors-grid";

export const dynamic = "force-dynamic";

export default async function ConnectorsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Connectors are restricted to admin users.
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Connectors"
        description="Company-wide (global) integrations, shared across all users. The SMTP/IMAP connector here is the shared company inbox everyone sees; personal per-user mailboxes are added under Settings → My email. Connect, test, and see what each one has read and written."
      />
      <ConnectorsGrid initial={await listConnectorViews()} />
    </div>
  );
}
