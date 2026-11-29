import { RiArrowDownCircleLine, RiArrowUpCircleLine } from "@/lib/icons/remix-shim";
import { formatCurrency } from "@/lib/format";
import type { ProductMargin } from "@/lib/crm/customer-profile";

function Row({ m, currency }: { m: ProductMargin; currency: string }) {
  return (
    <li className="flex items-center justify-between gap-3 text-sm">
      <span className="truncate">{m.name ?? `#${m.productId}`}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {formatCurrency(m.grossProfit, currency)}
        {m.marginPct != null ? <span className="ml-1">({m.marginPct.toFixed(0)}%)</span> : null}
      </span>
    </li>
  );
}

/** Most/least profitable products for this customer (§16). Page renders only
 * when productMargins is non-empty (costs loaded). */
export function ProductMarginsPanel({
  productMargins,
  currency,
}: {
  productMargins: ProductMargin[];
  currency: string;
}) {
  const top = productMargins.slice(0, 3);
  const bottom = productMargins.length > 3 ? productMargins.slice(-3).reverse() : [];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1 flex items-center gap-1 text-xs font-medium text-emerald-600">
          <RiArrowUpCircleLine className="size-3.5" /> Most profitable
        </div>
        <ul className="space-y-1">
          {top.map((m) => (
            <Row key={m.productId} m={m} currency={currency} />
          ))}
        </ul>
      </div>
      {bottom.length ? (
        <div>
          <div className="mb-1 flex items-center gap-1 text-xs font-medium text-rose-600">
            <RiArrowDownCircleLine className="size-3.5" /> Least profitable
          </div>
          <ul className="space-y-1">
            {bottom.map((m) => (
              <Row key={m.productId} m={m} currency={currency} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
