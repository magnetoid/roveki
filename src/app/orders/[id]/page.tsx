import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { requirePageUser } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { getOrderDetail } from "@/lib/crm/orders";
import { companyHref } from "@/lib/crm/company-links";
import { isPluginEnabled } from "@/lib/plugins";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { orderStatusBadgeClass } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";
import { fetchOrderDetailSafe } from "@/lib/woo/order-detail";
import { ReorderButton } from "@/components/orders/start-order";
import {
  AddressCard,
  CustomerNoteCard,
  FeeRows,
  OrderTimeline,
  RefundBreakdown,
  VariationChips,
} from "./order-enriched";

export const dynamic = "force-dynamic";

const prettySlug = (s: string) => s.replace(/[-_]+/g, " ");

function Row({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex justify-between", className)}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requirePageUser(); // read-only display of synced Woo data
  // Drafts are commerce-gated, so only offer "Reorder" to roles that can actually
  // open the draft it creates — otherwise the click makes an orphan draft and
  // bounces them to the dashboard.
  const canDraft = (ROLE_SETS.commerceSalesUp as string[]).includes(viewer.role);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [order, storeCur, live, companiesPluginOn] = await Promise.all([
    getOrderDetail(id),
    storeCurrency(),
    fetchOrderDetailSafe(id), // read-only live enrichment; null when Woo is off/unreachable
    isPluginEnabled("companies"),
  ]);
  if (!order) notFound();
  const companyLink = companyHref(order.company, companiesPluginOn);
  const liveItemVariations = new Map<number, { label: string; value: string }[]>(
    live?.items.map((i) => [i.id, i.variations] as [number, { label: string; value: string }[]]) ?? [],
  );

  const cur = order.currency || storeCur;
  const ship = (order.shipping ?? {}) as Record<string, string>;
  const shipLines = [
    [ship.first_name, ship.last_name].filter(Boolean).join(" "),
    ship.company,
    ship.address_1,
    ship.address_2,
    [ship.city, ship.postcode].filter(Boolean).join(" "),
    ship.country,
  ].filter((l) => l && l.trim());
  const refunded = Number(order.refundedTotal) > 0;
  const discount = Number(order.discountTotal) > 0;
  const coupons = Array.isArray(order.couponCodes) ? order.couponCodes : [];

  return (
    <div className="space-y-6">
      <SetBreadcrumb label={`Order #${order.number ?? order.id}`} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/orders" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
            <RiArrowLeftLine className="size-4" /> All orders
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-19 font-semibold tracking-[-0.02em]">
            Order #{order.number ?? order.id}
            <Badge className={cn("capitalize", orderStatusBadgeClass(order.status))}>
              {order.status ?? "—"}
            </Badge>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {order.customerKey ? (
              <Link href={`/contacts/${encodeURIComponent(order.customerKey)}`} className="font-medium text-foreground hover:underline">
                {order.customerName}
              </Link>
            ) : (
              (order.customerName ?? "Guest")
            )}
            {order.company ? (
              <>
                {" · "}
                {companyLink ? (
                  <Link href={companyLink} className="hover:underline">
                    {order.company}
                  </Link>
                ) : (
                  order.company
                )}
              </>
            ) : null}
          </p>
        </div>
        <div className="text-right text-sm text-muted-foreground">
          {canDraft ? (
            <div className="mb-2 flex justify-end">
              <ReorderButton orderId={order.id} />
            </div>
          ) : null}
          <div>Placed {formatDate(order.dateCreated)}</div>
          {order.datePaid ? <div>Paid {formatDate(order.datePaid)}</div> : null}
          {order.paymentMethod ? <div className="capitalize">{prettySlug(order.paymentMethod)}</div> : null}
          {live?.transactionId ? <div className="text-xs">Txn {live.transactionId}</div> : null}
          {order.createdVia ? <div className="text-xs capitalize">via {prettySlug(order.createdVia)}</div> : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Items ({formatNumber(order.itemsCount ?? order.items.length)})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-13">
              <thead className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">Product</th>
                  <th className="hidden px-4 py-2 sm:table-cell">SKU</th>
                  <th className="px-4 py-2 text-right">Qty</th>
                  <th className="px-4 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {order.items.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                      No line items recorded for this order.
                    </td>
                  </tr>
                ) : (
                  order.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-4 py-2.5">
                        {it.name ?? "—"}
                        <VariationChips variations={liveItemVariations.get(it.id) ?? []} />
                      </td>
                      <td className="hidden px-4 py-2.5 text-xs text-muted-foreground sm:table-cell">{it.sku ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{it.quantity ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(it.total, cur)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Totals</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {discount ? <Row label="Discount" value={`−${formatCurrency(order.discountTotal, cur)}`} /> : null}
            <Row label="Shipping" value={formatCurrency(order.shippingTotal, cur)} />
            <Row label="Tax" value={formatCurrency(order.totalTax, cur)} />
            <FeeRows fees={live?.fees ?? []} currency={cur} />
            <div className="flex justify-between border-t pt-1.5 text-base font-medium">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(order.total, cur)}</span>
            </div>
            {refunded ? (
              <Row label="Refunded" value={`−${formatCurrency(order.refundedTotal, cur)}`} className="text-red-600 dark:text-red-400" />
            ) : null}
            {live ? <RefundBreakdown refunds={live.refunds} currency={cur} /> : null}
            {coupons.length ? (
              <div className="flex flex-wrap gap-1 pt-1">
                {coupons.map((c) => (
                  <Badge key={c} variant="outline" className="text-10">{c}</Badge>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Shipping</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {shipLines.length ? (
              <div className="space-y-0.5">
                {shipLines.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            ) : (
              <p>No shipping address on file.</p>
            )}
            {order.shippingMethod ? <p className="mt-2">via {order.shippingMethod}</p> : null}
          </CardContent>
        </Card>
        {live?.billing ? <AddressCard title="Billing" address={live.billing} /> : null}
      </div>

      {live ? <CustomerNoteCard note={live.customerNote} /> : null}
      {live ? <OrderTimeline entries={live.timeline} /> : null}
    </div>
  );
}
