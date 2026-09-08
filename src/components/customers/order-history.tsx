"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { orderStatusBadgeClass } from "@/lib/ui/labels";
import { ReorderButton } from "@/components/orders/start-order";
import type { ProfileOrder } from "@/lib/crm/customer-profile";

const fieldCls = "h-8 rounded-md border bg-background px-2 text-xs";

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
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={fieldCls} aria-label="Filter by status">
          <option value="">All statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        {productNames.length > 1 ? (
          <select value={product} onChange={(e) => setProduct(e.target.value)} className={`${fieldCls} max-w-[10rem]`} aria-label="Filter by product">
            <option value="">All products</option>
            {productNames.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        ) : null}
        {brands.length > 1 ? (
          <select value={brand} onChange={(e) => setBrand(e.target.value)} className={fieldCls} aria-label="Filter by brand">
            <option value="">All brands</option>
            {brands.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        ) : null}
        {categories.length > 1 ? (
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={fieldCls} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        ) : null}
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={fieldCls} aria-label="From date" title="From date" />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={fieldCls} aria-label="To date" title="To date" />
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={refundedOnly} onChange={(e) => setRefundedOnly(e.target.checked)} /> Refunded
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={discountedOnly} onChange={(e) => setDiscountedOnly(e.target.checked)} /> Discounted
        </label>
        <input
          type="number"
          value={minValue}
          onChange={(e) => setMinValue(e.target.value)}
          placeholder="Min £"
          className={`${fieldCls} w-20`}
          aria-label="Minimum value"
        />
        <span className="ml-auto text-muted-foreground">{filtered.length} of {orders.length}</span>
      </div>

      <div className="max-h-[30rem] overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-card text-left text-muted-foreground">
            <tr className="border-b">
              <th className="w-6 px-2 py-2"></th>
              <th className="px-2 py-2 font-medium">Date</th>
              <th className="px-2 py-2 font-medium">Order</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 text-right font-medium">ex-VAT</th>
              <th className="px-2 py-2 text-right font-medium">inc-VAT</th>
            </tr>
          </thead>
          {filtered.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={6} className="h-16 text-center text-muted-foreground">No matching orders.</td>
              </tr>
            </tbody>
          ) : (
            filtered.map((o) => {
                const isOpen = open.has(o.id);
                const refunded = Number(o.refundedTotal) > 0;
                return (
                  <tbody key={o.id} className="border-b last:border-0">
                    <tr className="cursor-pointer hover:bg-muted/40" onClick={() => toggle(o.id)}>
                      <td className="px-2 py-2 text-muted-foreground">
                        <RiArrowRightSLine className={`size-4 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">{formatDate(o.dateCreated)}</td>
                      <td className="px-2 py-2">
                        #{o.number ?? o.id}
                        {refunded ? <span className="ml-1 text-xs text-rose-600">↩</span> : null}
                        {o.couponCodes && o.couponCodes.length ? <span className="ml-1 text-xs text-amber-600">%</span> : null}
                      </td>
                      <td className="px-2 py-2">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${orderStatusBadgeClass(o.status)}`}>
                          {o.status ?? "—"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatCurrency(o.totalExVat, currency)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatCurrency(o.totalIncVat, currency)}</td>
                    </tr>
                    {isOpen ? (
                      <tr className="bg-muted/20">
                        <td></td>
                        <td colSpan={5} className="px-2 py-2">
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
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                );
              })
            )}
        </table>
      </div>
    </div>
  );
}
