import Link from "next/link";
import { RiArrowRightLine } from "@/lib/icons/remix-shim";
import { formatCurrency, formatNumber } from "@/lib/format";
import type { CrossSellOpportunity } from "@/lib/analytics/cross-sell";

/** Store-wide cross-sell opportunity board. Read-only: it surfaces where the
 * latent revenue is; drafting/sending a nudge stays on the customer profile,
 * behind the existing consent gates (approve-to-send only). */
export function CrossSellBoard({
  rows,
  currency,
}: {
  rows: CrossSellOpportunity[];
  currency: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No cross-sell opportunities yet — these appear once there are enough co-purchases to compute reliable product
        affinity (run a recompute after syncing orders).
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">Opportunity</th>
            <th className="px-4 py-2 text-right font-medium">Accounts</th>
            <th className="px-4 py-2 text-right font-medium">Est. latent revenue</th>
            <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Attach rate</th>
            <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Lift</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={`${r.anchorId}-${r.recommendId}`} className="transition-colors hover:bg-muted/40">
              <td className="px-4 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Link href={`/products/${r.anchorId}`} className="truncate font-medium hover:underline">
                    {r.anchorName ?? `#${r.anchorId}`}
                  </Link>
                  <RiArrowRightLine className="size-3.5 shrink-0 text-muted-foreground" />
                  <Link href={`/products/${r.recommendId}`} className="truncate text-primary hover:underline">
                    {r.recommendName ?? `#${r.recommendId}`}
                  </Link>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  buy the first, rarely the second
                </div>
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(r.reach)}</td>
              <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                {r.latentRevenue != null ? formatCurrency(r.latentRevenue, currency, 0) : "—"}
              </td>
              <td className="hidden px-4 py-2.5 text-right tabular-nums text-muted-foreground sm:table-cell">
                {r.confidence != null ? `${Math.round(r.confidence * 100)}%` : "—"}
              </td>
              <td className="hidden px-4 py-2.5 text-right tabular-nums text-muted-foreground md:table-cell">
                {r.lift.toFixed(1)}×
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
