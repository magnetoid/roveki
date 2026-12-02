import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PluginDisabled } from "@/components/plugin-disabled";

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
  if (!(await isPluginEnabled("store"))) return <PluginDisabled title="Order" name="Online store" />;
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
            <ArrowLeftIcon className="size-4" /> All orders
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-3xl font-semibold tracking-tight text-heading">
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
          <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="hidden sm:table-cell">SKU</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground whitespace-normal">
                      No line items recorded for this order.
                    </TableCell>
                  </TableRow>
                ) : (
                  order.items.map((it) => (
                    <TableRow key={it.id}>
                      <TableCell className="whitespace-normal">
                        {it.name ?? "—"}
                        <VariationChips variations={liveItemVariations.get(it.id) ?? []} />
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell whitespace-normal">{it.sku ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums whitespace-normal">{it.quantity ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums whitespace-normal">{formatCurrency(it.total, cur)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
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
                  <Badge key={c} variant="outline" className="text-2xs">{c}</Badge>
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
