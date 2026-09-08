import Link from "next/link";
import { RiExternalLinkLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { credentialsStatus, publicAppUrl } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginToggle } from "@/components/admin/plugin-toggle";
import { StripePluginForm } from "@/components/admin/stripe-plugin-form";

export const dynamic = "force-dynamic";

export default async function StripePluginPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [status, enabled] = await Promise.all([credentialsStatus(), isPluginEnabled("stripe")]);
  const base = publicAppUrl();
  const webhookUrl = `${base || "https://your-app.example.com"}/api/stripe/webhook`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Stripe
            {enabled ? (
              <Badge variant="outline" className="border-emerald-500 text-[10px] text-emerald-600">on</Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">off</Badge>
            )}
          </span>
        }
        description={
          <Link href="/admin/plugins" className="hover:underline">← All plugins</Link>
        }
      >
        <PluginToggle id="stripe" enabled={enabled} label="Stripe" />
      </PageHeader>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <span className="text-muted-foreground">Payments · </span>
        {status.stripeConfigured ? (
          <span className="font-medium text-emerald-600">
            Key saved{status.stripeMode ? ` · ${status.stripeMode} mode` : ""}
          </span>
        ) : (
          <span className="font-medium text-amber-600">No key yet — invoices save as local drafts until you add one.</span>
        )}
        {!enabled ? (
          <span className="text-muted-foreground"> · plugin is off (Invoices hidden from the sidebar)</span>
        ) : null}
      </div>

      <div className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">API keys</h2>
        <StripePluginForm secretKeyMask={status.stripeSecretKey} webhookMask={status.stripeWebhookSecret} />
      </div>

      <div className="rounded-lg border bg-card p-4 text-sm">
        <h2 className="mb-2 text-sm font-semibold">Webhook endpoint</h2>
        <p className="text-muted-foreground">
          In Stripe → Developers → Webhooks, add an endpoint pointing at this URL (events: <code>invoice.*</code>), then
          paste its signing secret above so payment status reconciles automatically.
        </p>
        <code className="mt-2 block break-all rounded bg-muted px-2 py-1.5 text-xs">{webhookUrl}</code>
      </div>

      <div className="text-sm">
        {enabled ? (
          <Link href="/invoices" className="inline-flex items-center gap-1 text-primary hover:underline">
            Open Invoices <RiExternalLinkLine className="size-4" />
          </Link>
        ) : (
          <span className="text-muted-foreground">Turn the plugin on to show Invoices in the sidebar.</span>
        )}
      </div>
    </div>
  );
}
