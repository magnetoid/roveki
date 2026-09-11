import Link from "next/link";
import { Panel } from "@/components/briefing/primitives";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { ORDER_STATUS_LABELS, orderStatusBadgeClass } from "@/lib/ui/labels";
import { NewOrderButton } from "@/components/orders/start-order";
import type { ProfileOrder } from "@/lib/crm/customer-profile";

/**
 * The last three orders, as an answer to "what have they been buying lately".
 *
 * The full history moved to its own tab; three rows is what a 360 needs to
 * confirm the account is alive and what a normal basket looks like. Totals here
 * are inc-VAT — they are the order's own total, which is what the customer
 * paid — and the caption says so, because the strip above this is ex-VAT.
 */
export function RecentOrders({
  customerKey,
  orders,
  currency,
  canOrder,
}: {
  customerKey: string;
  orders: ProfileOrder[];
  currency: string;
  canOrder: boolean;
}) {
  const shown = orders.slice(0, 3);

  return (
    <Panel
      title="Recent orders"
      caption="Totals are inc-VAT, as the store charged them."
      action={
        orders.length > 0 ? (
          <Link href="?tab=orders" className="text-[12.5px] font-bold hover:underline">
            All {formatNumber(orders.length)} →
          </Link>
        ) : null
      }
    >
      {shown.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-muted-foreground">
          No orders yet — nothing has been bought under this contact.
          {canOrder ? <NewOrderButton customerKey={customerKey} /> : null}
        </div>
      ) : (
        <div className="flex flex-col">
          {shown.map((o, i) => (
            <div
              key={o.id}
              className={`flex flex-wrap items-center justify-between gap-3 py-[9px] ${i > 0 ? "border-t" : ""}`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <Link href={`/orders/${o.id}`} className="text-[13px] font-bold hover:underline">
                  #{o.number ?? o.id}
                </Link>
                <span className="text-[12.5px] text-muted-foreground">
                  {formatDate(o.dateCreated)} · {formatNumber(o.itemsCount)} item
                  {o.itemsCount === 1 ? "" : "s"}
                </span>
                {o.status ? (
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-[1px] text-[11px] font-bold ${orderStatusBadgeClass(o.status)}`}
                  >
                    {ORDER_STATUS_LABELS[o.status] ?? o.status}
                  </span>
                ) : null}
              </div>
              <span className="text-[13px] font-black tabular-nums">{formatCurrency(o.totalIncVat, currency)}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
