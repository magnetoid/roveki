"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { orderStatusBadgeClass } from "@/lib/ui/labels";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReorderButton } from "@/components/orders/start-order";
import type { ProfileOrder } from "@/lib/crm/customer-profile";

export function OrderHistory({
  orders,
  currency,
  canOrder = false,
}: {
  orders: ProfileOrder[];
  currency: string;
  /** Show the per-order Reorder action. Off unless the seat may create orders. */
  canOrder?: boolean;
}) {
  const uid = useId();
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [status, setStatus] = useState("");
  const [product, setProduct] = useState("");
  const [brand, setBrand] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [refundedOnly, setRefundedOnly] = useState(false);
  const [discountedOnly, setDiscountedOnly] = useState(false);
  const [minValue, setMinValue] = useState("");
  const [category, setCategory] = useState("");

  const statuses = useMemo(
    () => [...new Set(orders.map((o) => o.status).filter(Boolean))] as string[],
    [orders],
  );
  const productNames = useMemo(
    () => [...new Set(orders.flatMap((o) => o.items.map((i) => i.name).filter(Boolean)))].sort() as string[],
    [orders],
  );
  const brands = useMemo(
    () => [...new Set(orders.flatMap((o) => o.items.map((i) => i.brand).filter(Boolean)))].sort() as string[],
    [orders],
  );
  const categories = useMemo(
    () => [...new Set(orders.flatMap((o) => o.items.map((i) => i.category).filter(Boolean)))].sort() as string[],
    [orders],
  );

  const filtered = useMemo(() => {
    const fromTs = dateFrom ? new Date(dateFrom).getTime() : null;
    const toTs = dateTo ? new Date(dateTo).getTime() + 86_400_000 : null; // inclusive of the end day
    return orders.filter((o) => {
      if (status && o.status !== status) return false;
      if (product && !o.items.some((i) => i.name === product)) return false;
      if (brand && !o.items.some((i) => i.brand === brand)) return false;
      if (category && !o.items.some((i) => i.category === category)) return false;
      if (refundedOnly && !(Number(o.refundedTotal) > 0)) return false;
      if (discountedOnly && !(o.couponCodes && o.couponCodes.length)) return false;
      if (minValue && (Number(o.totalExVat) || 0) < Number(minValue)) return false;
      if (fromTs || toTs) {
        const ts = o.dateCreated ? new Date(o.dateCreated).getTime() : null;
        if (ts == null) return false;
        if (fromTs && ts < fromTs) return false;
        if (toTs && ts >= toTs) return false;
      }
      return true;
    });
  }, [orders, status, product, brand, category, dateFrom, dateTo, refundedOnly, discountedOnly, minValue]);

  function toggle(id: number) {
    setOpen((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <NativeSelect size="sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <NativeSelectOption value="">All statuses</NativeSelectOption>
          {statuses.map((s) => (
            <NativeSelectOption key={s} value={s}>{s}</NativeSelectOption>
          ))}
        </NativeSelect>
        {productNames.length > 1 ? (
          <NativeSelect size="sm" value={product} onChange={(e) => setProduct(e.target.value)} className="max-w-[10rem]" aria-label="Filter by product">
            <NativeSelectOption value="">All products</NativeSelectOption>
            {productNames.map((p) => (
              <NativeSelectOption key={p} value={p}>{p}</NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
        {brands.length > 1 ? (
          <NativeSelect size="sm" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Filter by brand">
            <NativeSelectOption value="">All brands</NativeSelectOption>
            {brands.map((b) => (
              <NativeSelectOption key={b} value={b}>{b}</NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
        {categories.length > 1 ? (
          <NativeSelect size="sm" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
            <NativeSelectOption value="">All categories</NativeSelectOption>
            {categories.map((c) => (
              <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
        <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8.5 w-auto text-xs" aria-label="From date" title="From date" />
        <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8.5 w-auto text-xs" aria-label="To date" title="To date" />
        <Label htmlFor={`${uid}-refunded`} className="gap-1.5 text-xs font-normal">
          <Checkbox id={`${uid}-refunded`} checked={refundedOnly} onCheckedChange={(c) => setRefundedOnly(c)} /> Refunded
        </Label>
        <Label htmlFor={`${uid}-discounted`} className="gap-1.5 text-xs font-normal">
          <Checkbox id={`${uid}-discounted`} checked={discountedOnly} onCheckedChange={(c) => setDiscountedOnly(c)} /> Discounted
        </Label>
        <Input
          type="number"
          value={minValue}
          onChange={(e) => setMinValue(e.target.value)}
          placeholder="Min £"
          className="h-8.5 w-20 text-xs"
          aria-label="Minimum value"
        />
        <span className="ml-auto text-muted-foreground">{filtered.length} of {orders.length}</span>
      </div>

      <div className="max-h-[30rem] overflow-auto rounded-md border [&_[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader className="sticky top-0 bg-card">
            <TableRow>
              <TableHead className="w-6 px-2"></TableHead>
              <TableHead className="px-2">Date</TableHead>
              <TableHead className="px-2">Order</TableHead>
              <TableHead className="px-2">Status</TableHead>
              <TableHead className="px-2 text-right">ex-VAT</TableHead>
              <TableHead className="px-2 text-right">inc-VAT</TableHead>
            </TableRow>
          </TableHeader>
          {filtered.length === 0 ? (
            <TableBody>
              <TableRow>
                <TableCell colSpan={6} className="h-16 text-center text-muted-foreground">No matching orders.</TableCell>
              </TableRow>
            </TableBody>
          ) : (
            filtered.map((o) => {
                const isOpen = open.has(o.id);
                const refunded = Number(o.refundedTotal) > 0;
                return (
                  <TableBody key={o.id} className="border-b last:border-0">
                    <TableRow className={isOpen ? "cursor-pointer border-b-0" : "cursor-pointer"} onClick={() => toggle(o.id)}>
                      <TableCell className="px-2 py-2 text-muted-foreground">
                        <ChevronRightIcon className={`size-4 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                      </TableCell>
                      <TableCell className="px-2 py-2">{formatDate(o.dateCreated)}</TableCell>
                      <TableCell className="px-2 py-2">
                        #{o.number ?? o.id}
                        {refunded ? <span className="ml-1 text-xs text-rose-600">↩</span> : null}
                        {o.couponCodes && o.couponCodes.length ? <span className="ml-1 text-xs text-amber-600">%</span> : null}
                      </TableCell>
                      <TableCell className="px-2 py-2">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${orderStatusBadgeClass(o.status)}`}>
                          {o.status ?? "—"}
                        </span>
                      </TableCell>
                      <TableCell className="px-2 py-2 text-right tabular-nums">{formatCurrency(o.totalExVat, currency)}</TableCell>
                      <TableCell className="px-2 py-2 text-right tabular-nums">{formatCurrency(o.totalIncVat, currency)}</TableCell>
                    </TableRow>
                    {isOpen ? (
                      <TableRow className="bg-muted/20">
                        <TableCell></TableCell>
                        <TableCell colSpan={5} className="px-2 py-2 whitespace-normal">
                          <ul className="mb-2 space-y-0.5">
                            {o.items.map((it, i) => (
                              <li key={i} className="flex justify-between gap-3">
                                <span className="truncate">
                                  {it.productId ? (
                                    <Link href={`/products/${it.productId}`} className="hover:underline">
                                      {it.name ?? "—"}
                                    </Link>
                                  ) : (
                                    it.name ?? "—"
                                  )}{" "}
                                  × {formatNumber(it.quantity)}
                                  {it.category ? <span className="ml-1 text-xs text-muted-foreground">· {it.category}</span> : null}
                                </span>
                                <span className="shrink-0 tabular-nums text-muted-foreground">{formatCurrency(it.total, currency)}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            {o.paymentMethod ? <span>Paid via {o.paymentMethod}</span> : null}
                            {o.shippingMethod ? <span>· {o.shippingMethod}</span> : null}
                            {o.createdVia ? <span>· via {o.createdVia}</span> : null}
                            {o.couponCodes && o.couponCodes.length ? (
                              <span className="text-amber-600">· coupons: {o.couponCodes.join(", ")}</span>
                            ) : null}
                            {refunded ? (
                              <span className="text-rose-600">· refunded {formatCurrency(o.refundedTotal, currency)}</span>
                            ) : null}
                            {o.grossProfit != null ? (
                              <span>
                                · GP {formatCurrency(o.grossProfit, currency)}
                                {o.marginPct != null ? ` (${o.marginPct.toFixed(0)}%)` : ""}
                              </span>
                            ) : null}
                          </div>
                          {/* Inside the expanded panel rather than the summary row:
                              the row itself is a click-to-toggle target, so a button
                              there would collapse the order the moment you used it. */}
                          {canOrder ? (
                            <div className="mt-2 flex justify-end">
                              <ReorderButton orderId={o.id} />
                            </div>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                );
              })
            )}
        </Table>
      </div>
    </div>
  );
}
