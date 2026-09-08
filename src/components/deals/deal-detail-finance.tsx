"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCloseLine, RiExternalLinkLine, RiFileCopyLine, RiLoader4Line, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCurrency, formatDate } from "@/lib/format";
import { INVOICE_STATUS_LABEL, type InvoiceStatus } from "@/lib/stripe/types";
import { NewDealInvoiceDialog } from "@/components/deals/new-deal-invoice-dialog";
import { NewPaymentLinkDialog } from "@/components/deals/new-payment-link-dialog";
import type { BoardDeal } from "@/lib/crm/deals";
import type { Invoice, PaymentLink } from "@/db/schema";
import { cn } from "@/lib/utils";

const INVOICE_STATUS_STYLE: Record<string, string> = {
  draft: "text-muted-foreground",
  open: "border-amber-500 text-amber-600",
  paid: "border-emerald-500 text-emerald-600",
  void: "text-muted-foreground",
  uncollectible: "border-red-500 text-red-600",
};

/** Format an invoice date (created), tolerating string | Date. */
function toDate(v: string | Date | null): string {
  return formatDate(v);
}
/* ------------------------------------------------------------------ */
/* Invoices card                                                       */
/* ------------------------------------------------------------------ */

export function InvoicesCard({
  deal,
  invoices,
  currency,
  stripeConfigured,
}: {
  deal: BoardDeal;
  invoices: Invoice[];
  currency: string;
  stripeConfigured: boolean;
}) {
  const recipient = deal.customerKey
    ? { customerKey: deal.customerKey, name: deal.customerName ?? deal.customerKey }
    : null;

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Invoices</h2>
        <NewDealInvoiceDialog dealId={deal.id} stripeConfigured={stripeConfigured} recipient={recipient} />
      </div>

      {!stripeConfigured ? (
        <div className="border-b bg-amber-500/5 px-4 py-2 text-xs text-amber-700 dark:text-amber-400">
          Connect Stripe in Super Admin → Plugins to send invoices. You can still raise local drafts to track the
          billing.
        </div>
      ) : null}

      {invoices.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          No invoices yet — raise one with “New invoice”.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Invoice</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
              <th className="hidden px-4 py-2 font-medium sm:table-cell">Created</th>
              <th className="px-4 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {invoices.map((inv) => (
              <InvoiceRow key={inv.id} inv={inv} currency={currency} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function InvoiceRow({ inv, currency }: { inv: Invoice; currency: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmingVoid, setConfirmingVoid] = useState(false);
  const ccy = (inv.currency || currency || "gbp").toUpperCase();

  async function call(path: string, ok: string, key: string) {
    setBusy(key);
    try {
      const res = await fetch(`/api/invoices/${inv.id}/${path}`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Action failed");
      toast.success(ok);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  function send() {
    call("send", "Invoice finalized & emailed", "send");
  }

  const isDraft = inv.status === "draft";

  return (
    <tr className="transition-colors hover:bg-muted/40">
      <td className="px-4 py-2.5">
        <Link href={`/invoices/${inv.id}`} className="font-medium text-primary hover:underline">
          {inv.number ?? `#${inv.id}`}
        </Link>
      </td>
      <td className="px-4 py-2.5">
        <Badge variant="outline" className={cn("text-[10px]", INVOICE_STATUS_STYLE[inv.status])}>
          {INVOICE_STATUS_LABEL[inv.status as InvoiceStatus] ?? inv.status}
        </Badge>
      </td>
      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
        {formatCurrency(Number(inv.total) || 0, ccy)}
      </td>
      <td className="hidden px-4 py-2.5 text-muted-foreground sm:table-cell">{toDate(inv.createdAt)}</td>
      <td className="px-4 py-2.5">
        <div className="flex items-center justify-end gap-1">
          {isDraft ? (
            <>
              <Button size="sm" disabled={!!busy} onClick={send}>
                {busy === "send" ? (
                  <RiLoader4Line className="size-4 animate-spin" />
                ) : (
                  <RiSendPlaneLine className="size-4" />
                )}
                Send
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!!busy}
                className="text-red-600"
                onClick={() => setConfirmingVoid(true)}
              >
                {busy === "void" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCloseLine className="size-4" />}
                Void
              </Button>
              <ConfirmDialog
                open={confirmingVoid}
                title="Void this invoice?"
                description="This cannot be undone."
                confirmLabel="Void"
                destructive
                onConfirm={() => call("void", "Invoice voided", "void")}
                onClose={() => setConfirmingVoid(false)}
              />
            </>
          ) : (
            <Button size="sm" variant="outline" render={<Link href={`/invoices/${inv.id}`} />}>
              <RiExternalLinkLine className="size-4" /> View
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------------ */
/* Payment links card — Super Payments                                 */
/* ------------------------------------------------------------------ */

const PAYMENT_LINK_STATUS_STYLE: Record<string, string> = {
  paid: "border-emerald-500 text-emerald-600",
  unpaid: "border-amber-500 text-amber-600",
  failed: "border-red-500 text-red-600",
  cancelled: "text-muted-foreground",
  expired: "text-muted-foreground",
};

const PAYMENT_LINK_STATUS_LABEL: Record<string, string> = {
  paid: "Paid",
  unpaid: "Unpaid",
  failed: "Failed",
  cancelled: "Cancelled",
  expired: "Expired",
};

export function PaymentLinksCard({
  deal,
  paymentLinks,
  currency,
  superEnabled,
}: {
  deal: BoardDeal;
  paymentLinks: PaymentLink[];
  currency: string;
  superEnabled: boolean;
}) {
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Payment links</h2>
        {superEnabled ? (
          <NewPaymentLinkDialog
            dealId={deal.id}
            defaultAmount={deal.value ?? undefined}
            defaultDescription={deal.title}
            defaultCurrency={currency}
          />
        ) : null}
      </div>

      {!superEnabled ? (
        <div className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
          Enable &amp; configure the{" "}
          <Link href="/admin/plugins/superpayments" className="text-primary hover:underline">
            Super Payments plugin
          </Link>{" "}
          in Super Admin → Plugins to raise payment links.
        </div>
      ) : null}

      {paymentLinks.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          {superEnabled
            ? "No payment links yet — raise one with “New payment link”."
            : "No payment links yet."}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-right font-medium">Amount</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="hidden px-4 py-2 font-medium sm:table-cell">Created</th>
              <th className="px-4 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {paymentLinks.map((link) => (
              <PaymentLinkRow key={link.id} link={link} currency={currency} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PaymentLinkRow({ link, currency }: { link: PaymentLink; currency: string }) {
  const ccy = (link.currency || currency || "gbp").toUpperCase();

  async function copy() {
    if (!link.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success("Payment link copied");
    } catch {
      toast.error("Could not copy link");
    }
  }

  return (
    <tr className="transition-colors hover:bg-muted/40">
      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
        {formatCurrency((link.amountMinor ?? 0) / 100, ccy)}
      </td>
      <td className="px-4 py-2.5">
        <Badge variant="outline" className={cn("text-[10px]", PAYMENT_LINK_STATUS_STYLE[link.status])}>
          {PAYMENT_LINK_STATUS_LABEL[link.status] ?? link.status}
        </Badge>
        {link.description ? (
          <div className="mt-0.5 max-w-[16rem] truncate text-xs text-muted-foreground">{link.description}</div>
        ) : null}
      </td>
      <td className="hidden px-4 py-2.5 text-muted-foreground sm:table-cell">{toDate(link.createdAt)}</td>
      <td className="px-4 py-2.5">
        <div className="flex items-center justify-end gap-1">
          {link.url ? (
            <>
              <Button size="sm" variant="ghost" onClick={copy} title="Copy link">
                <RiFileCopyLine className="size-4" /> Copy link
              </Button>
              <Button
                size="sm"
                variant="outline"
                render={<a href={link.url} target="_blank" rel="noopener noreferrer" />}
              >
                <RiExternalLinkLine className="size-4" /> Open
              </Button>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">No link URL</span>
          )}
        </div>
      </td>
    </tr>
  );
}
