import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { getInvoiceById } from "@/lib/billing/invoices";
import { getDealById } from "@/lib/crm/deals";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { INVOICE_STATUS_LABEL, type InvoiceStatus } from "@/lib/stripe/types";
import { InvoiceActions } from "@/components/invoices/invoice-actions";
import { formatCurrency, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<string, string> = {
  draft: "text-muted-foreground",
  open: "border-amber-500 text-amber-600",
  paid: "border-emerald-500 text-emerald-600",
  void: "text-muted-foreground",
  uncollectible: "border-red-500 text-red-600",
};

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  // sales+, like /deals/[id] next door and all four invoice APIs. This page was
  // the only invoice or deal surface reachable by any signed-in session: it
  // renders the customer, the line amounts, the totals and the parent deal, and
  // the ids are sequential integers, so a `support` seat could walk /invoices/1,
  // 2, 3 … and read the lot. Found by the deal-visibility scan
  // (lib/crm/deal-visibility.test.ts) while fixing the same defect on the
  // contact and company 360s.
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Invoice" min="sales" />;
  if (!(await isPluginEnabled("stripe"))) return <PluginDisabled title="Invoice" name="Stripe" />;
  const id = Number((await params).id);
  const inv = Number.isInteger(id) ? await getInvoiceById(id) : null;
  if (!inv) notFound();

  // Invoices are raised from a deal — link back to the parent deal when set.
  const deal = inv.dealId != null ? await getDealById(inv.dealId) : null;
  const backHref = inv.dealId != null ? `/deals/${inv.dealId}` : "/deals";

  const fmt = (v: string | number | null) =>
    formatCurrency(Number(v) || 0, (inv.currency || "gbp").toUpperCase());

  return (
    <div>
      <SetBreadcrumb label={`Invoice ${inv.number ?? `#${inv.id}`}`} />
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Invoice {inv.number ?? `#${inv.id}`}
            <Badge variant="outline" className={cn("text-10", STATUS_STYLE[inv.status])}>
              {INVOICE_STATUS_LABEL[inv.status as InvoiceStatus] ?? inv.status}
            </Badge>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={backHref} className="hover:underline">
              ← Back to {deal ? "deal" : "deals"}
            </Link>
            {deal ? (
              <Link href={`/deals/${deal.id}`} className="text-xs text-muted-foreground hover:underline">
                Part of deal: {deal.title}
              </Link>
            ) : null}
          </span>
        }
      >
        <InvoiceActions
          id={inv.id}
          status={inv.status}
          stripeInvoiceId={inv.stripeInvoiceId}
          hostedUrl={inv.hostedInvoiceUrl}
          pdfUrl={inv.invoicePdf}
        />
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Line items */}
        <div className="lg:col-span-2">
          <div className="overflow-hidden rounded-xl border bg-card">
            <table className="w-full text-13">
              <thead className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">Description</th>
                  <th className="px-4 py-2 text-right">Qty</th>
                  <th className="px-4 py-2 text-right">Unit</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {(inv.lineItems ?? []).map((l, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2.5">{l.description}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{l.quantity}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{fmt(l.unitAmount)}</td>
                    <td className="px-4 py-2.5 text-right font-medium tabular-nums">{fmt(l.quantity * l.unitAmount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t">
                <tr>
                  <td colSpan={3} className="px-4 py-2 text-right text-muted-foreground">Subtotal</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(inv.subtotal)}</td>
                </tr>
                {inv.tax ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-2 text-right text-muted-foreground">Tax</td>
                    <td className="px-4 py-2 text-right tabular-nums">{fmt(inv.tax)}</td>
                  </tr>
                ) : null}
                <tr className="font-medium">
                  <td colSpan={3} className="px-4 py-2 text-right">Total</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(inv.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {inv.memo ? <p className="mt-3 text-sm text-muted-foreground">{inv.memo}</p> : null}
        </div>

        {/* Meta */}
        <div className="space-y-4">
          <div className="rounded-xl border bg-card p-4 text-sm">
            <div className="mb-2 text-xs font-medium text-muted-foreground">Billed to</div>
            <div className="font-medium">{inv.name || inv.email}</div>
            <div className="text-muted-foreground">{inv.email}</div>
            {inv.customerKey ? (
              <Link href={`/contacts/${encodeURIComponent(inv.customerKey)}`} className="mt-1 inline-block text-xs text-primary hover:underline">
                View customer 360 →
              </Link>
            ) : null}
          </div>
          <div className="rounded-xl border bg-card p-4 text-sm">
            <dl className="space-y-1.5">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Created</dt>
                <dd>{formatRelative(inv.createdAt)}</dd>
              </div>
              {inv.dueDate ? (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Due</dt>
                  <dd>{formatRelative(inv.dueDate)}</dd>
                </div>
              ) : null}
              {inv.finalizedAt ? (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Sent</dt>
                  <dd>{formatRelative(inv.finalizedAt)}</dd>
                </div>
              ) : null}
              {inv.paidAt ? (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Paid</dt>
                  <dd className="text-emerald-600">{formatRelative(inv.paidAt)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Processor</dt>
                <dd className="capitalize">{inv.provider}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
