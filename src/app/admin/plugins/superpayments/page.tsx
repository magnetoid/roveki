import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { credentialsStatus, publicAppUrl } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginToggle } from "@/components/admin/plugin-toggle";
import { SuperPaymentsPluginForm, CopyWebhookUrl } from "@/components/admin/superpayments-plugin-form";

export const dynamic = "force-dynamic";

export default async function SuperPaymentsPluginPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [status, enabled] = await Promise.all([credentialsStatus(), isPluginEnabled("superpayments")]);
  const base = publicAppUrl();
  const webhookUrl = `${base || "https://your-app.example.com"}/api/superpayments/webhook`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Super Payments
            {enabled ? (
              <Badge variant="outline" className="border-emerald-500 text-[10px] text-emerald-600">on</Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">off</Badge>
            )}
          </span>
        }
        description={<Link href="/admin/plugins" className="hover:underline">← All plugins</Link>}
      >
        <PluginToggle id="superpayments" enabled={enabled} label="Super Payments" />
      </PageHeader>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <span className="text-muted-foreground">Payments · </span>
        {status.superConfigured ? (
          <span className="font-medium text-emerald-600">
            Configured{status.superMode ? ` · ${status.superMode} mode` : ""}
          </span>
        ) : (
          <span className="font-medium text-amber-600">
            Not configured yet — add a secret key and Brand ID to raise payment links.
          </span>
        )}
        {!enabled ? <span className="text-muted-foreground"> · plugin is off</span> : null}
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <p className="text-muted-foreground">
          Super Payments is a UK payment method where the customer earns cashback. Payment links are raised from a
          deal, then reconciled to paid via the webhook below.
        </p>
      </div>

      <div className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">API keys</h2>
        <SuperPaymentsPluginForm
          secretKeyMask={status.superSecretKey}
          brandId={status.superBrandId}
          webhookMask={status.superWebhookSecret}
        />
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <h2 className="mb-2 text-sm font-semibold">Webhook endpoint</h2>
        <p className="text-muted-foreground">
          In your Super Payments portal, add a webhook pointing at this URL, then paste its Confirmation ID (PWH_…)
          above so payment status reconciles automatically.
        </p>
        <CopyWebhookUrl url={webhookUrl} />
      </div>
    </div>
  );
}
