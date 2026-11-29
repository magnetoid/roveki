import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
      <p className="text-sm leading-[1.5] text-muted-foreground">
        No cross-sell opportunities yet — these appear once there are enough co-purchases to compute reliable product
        affinity (run a recompute after syncing orders).
      </p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Buys this → rarely that</TableHead>
          <TableHead className="w-[86px] text-right">Accounts</TableHead>
          <TableHead className="w-[66px] text-right">Lift</TableHead>
          <TableHead className="w-[78px] text-right">Attach</TableHead>
          <TableHead className="w-[96px] text-right">Latent</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={`${r.anchorId}-${r.recommendId}`}>
            <TableCell>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Link href={`/products/${r.anchorId}`} className="truncate font-medium text-foreground hover:underline">
                  {r.anchorName ?? `#${r.anchorId}`}
                </Link>
                <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <Link href={`/products/${r.recommendId}`} className="truncate text-label hover:underline">
                  {r.recommendName ?? `#${r.recommendId}`}
                </Link>
              </div>
            </TableCell>
            <TableCell
              className="text-right tabular-nums text-label"
              title="Accounts that bought the anchor but not the partner — the audience the estimate is built on"
            >
              {formatNumber(r.reach)}
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums text-foreground" title="How many times more likely the pair is than chance">
              {r.lift.toFixed(1)}×
            </TableCell>
            <TableCell className="text-right tabular-nums text-label" title="How often anchor-buyers also take the partner">
              {r.confidence != null ? `${Math.round(r.confidence * 100)}%` : "—"}
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums text-foreground" title="Accounts × the partner's list price — an estimate">
              {r.latentRevenue != null ? formatCurrency(r.latentRevenue, currency, 0) : "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
