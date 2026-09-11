import Link from "next/link";
import { RiArrowRightLine } from "@/lib/icons/remix-shim";
import { formatCurrency, formatNumber } from "@/lib/format";
import type { CrossSellOpportunity } from "@/lib/analytics/cross-sell";

/** Store-wide cross-sell opportunity board. Read-only: it surfaces where the
 * latent revenue is; drafting/sending a nudge stays on the customer profile,
 * behind the existing consent gates (approve-to-send only).
 *
 * The Accounts column stays even though the redesign is tight on width: latent
 * revenue IS accounts × the partner's price, so a board that prints the money
 * without the reach behind it shows a figure that cannot explain itself
 * (ADR 0011) — and "£9,240" from 4 accounts is a different proposition from
 * "£9,240" from 300. */
export function CrossSellBoard({
  rows,
  currency,
}: {
  rows: CrossSellOpportunity[];
  currency: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-[12.5px] leading-[1.5] text-muted-foreground">
        No cross-sell opportunities yet — these appear once there are enough co-purchases to compute reliable product
        affinity (run a recompute after syncing orders).
      </p>
    );
  }
  const head = "py-[7px] text-[10.5px] font-black uppercase tracking-[0.07em] text-muted-foreground";
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b">
            <th className={`${head} text-left`}>Buys this → rarely that</th>
            <th className={`${head} w-[86px] text-right`}>Accounts</th>
            <th className={`${head} w-[66px] text-right`}>Lift</th>
            <th className={`${head} w-[78px] text-right`}>Attach</th>
            <th className={`${head} w-[96px] text-right`}>Latent</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.anchorId}-${r.recommendId}`} className="border-b last:border-0">
              <td className="py-[9px] pr-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Link href={`/products/${r.anchorId}`} className="truncate font-bold text-foreground hover:underline">
                    {r.anchorName ?? `#${r.anchorId}`}
                  </Link>
                  <RiArrowRightLine className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <Link href={`/products/${r.recommendId}`} className="truncate text-label hover:underline">
                    {r.recommendName ?? `#${r.recommendId}`}
                  </Link>
                </div>
              </td>
              <td
                className="py-[9px] text-right tabular-nums text-label"
                title="Accounts that bought the anchor but not the partner — the audience the estimate is built on"
              >
                {formatNumber(r.reach)}
              </td>
              <td className="py-[9px] text-right font-bold tabular-nums text-foreground" title="How many times more likely the pair is than chance">
                {r.lift.toFixed(1)}×
              </td>
              <td className="py-[9px] text-right tabular-nums text-label" title="How often anchor-buyers also take the partner">
                {r.confidence != null ? `${Math.round(r.confidence * 100)}%` : "—"}
              </td>
              <td className="py-[9px] text-right font-bold tabular-nums text-foreground" title="Accounts × the partner's list price — an estimate">
                {r.latentRevenue != null ? formatCurrency(r.latentRevenue, currency, 0) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
