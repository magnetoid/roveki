import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerContact, wooOrders } from "@/db/schema";
import { requireSalesCommerceUser } from "@/lib/session";
import { getDraftView } from "@/lib/crm/order-drafts";
import { getBranding } from "@/lib/settings/branding";
import { isTwilioConfigured, isStoreShippingQuotesEnabled } from "@/lib/settings";
import { isEmailConfigured } from "@/lib/messaging";
import { checkWpTransport } from "@/lib/wp/actions/channel";
import { requiredPluginVersion } from "@/lib/wp/actions/create-order";
import { DraftWorkspace } from "./draft-workspace";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

export default async function OrderDraftPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("store"))) return <PluginDisabled title="Order draft" name="Online store" />;
  await requireSalesCommerceUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const draft = await getDraftView(id);
  if (!draft) notFound();

  // Store-write capability is resolved server-side so the panel degrades
  // gracefully (a reason, not a broken button) when writes aren't available.
  // Which plugin build this draft needs depends on what it carries — only a
  // draft with a delivery line requires the build that can apply one.
  const transport = await checkWpTransport(requiredPluginVersion(draft));
  // Everything the pay-link composer needs, resolved here so a channel with no
  // provider configured is never offered (graceful-off).
  const db = await getDb();
  // What the STORE says about the order this draft became. Without it the page
  // kept offering "copy pay-link" for an order that was already paid or
  // cancelled — the only status guard lived on the send route, and the copy
  // button walked straight past it.
  const [branding, emailReady, smsReady, storeQuotes, contact, storeOrder] = await Promise.all([
    getBranding(),
    isEmailConfigured(),
    isTwilioConfigured(),
    isStoreShippingQuotesEnabled(),
    draft.customerKey
      ? db
          .select({ phone: customerContact.phone })
          .from(customerContact)
          .where(eq(customerContact.customerKey, draft.customerKey))
          .limit(1)
      : Promise.resolve([]),
    draft.wooOrderId
      ? db
          .select({ status: wooOrders.status, total: wooOrders.total, datePaid: wooOrders.datePaid })
          .from(wooOrders)
          .where(eq(wooOrders.id, draft.wooOrderId))
          .limit(1)
      : Promise.resolve([]),
  ]);
  const hasCatalogueItems = draft.items.some((it) => it.productId != null);
  // Mixed drafts are refused (custom lines would undercharge vs the draft) —
  // surface that as the block reason rather than a silent drop.
  const hasCustomLines = draft.items.some((it) => it.productId == null && !!it.name?.trim());

  return (
    <div className="space-y-6">
      <SetBreadcrumb label={`Draft #${draft.id}`} />
      <div>
        <Link href="/orders?status=drafts" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeftIcon className="size-4" /> All drafts
        </Link>
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-heading">Draft #{draft.id}</h1>
      </div>
      <DraftWorkspace
        storeQuotes={storeQuotes}
        initial={{
          id: draft.id,
          status: draft.status,
          customerKey: draft.customerKey,
          companyName: draft.companyName,
          couponCode: draft.couponCode,
          currency: draft.currency,
          shippingLabel: draft.shippingLabel,
          shippingAmount: draft.shippingAmount,
          shippingAddress: draft.shippingAddress,
          note: draft.note,
          customerNote: draft.customerNote,
          items: draft.items.map((it) => ({
            productId: it.productId,
            // Without this the editor's first save drops the variant, and the
            // store then prices and charges the parent product instead.
            variationId: it.variationId,
            name: it.name,
            sku: it.sku,
            quantity: it.quantity,
            unitAmount: it.unitAmount,
          })),
        }}
        send={{
          draftId: draft.id,
          draftStatus: draft.status,
          delivery: draft.shippingLabel ? { label: draft.shippingLabel, amount: Number(draft.shippingAmount ?? 0) } : null,
          currency: draft.currency,
          wooOrderId: draft.wooOrderId,
          storeOrder: storeOrder[0]
            ? {
                status: storeOrder[0].status ?? null,
                total: storeOrder[0].total != null ? Number(storeOrder[0].total) : null,
                datePaid: storeOrder[0].datePaid ? storeOrder[0].datePaid.toISOString() : null,
              }
            : null,
          payUrl: draft.payUrl,
          hasCatalogueItems,
          hasCustomLines,
          transport: { available: transport.available, reason: transport.reason, detail: transport.detail },
          payLink: {
            customerName: draft.customerName,
            email: draft.customerKey,
            phone: contact[0]?.phone ?? null,
            brandName: branding.brandName,
            emailReady,
            // No number on file means nothing to send to, so don't offer SMS.
            smsReady: smsReady && Boolean(contact[0]?.phone),
          },
        }}
      />
    </div>
  );
}
