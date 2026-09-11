/**
 * The compact deals list on the Company 360 — one line per deal, newest first.
 *
 * The redesign drops the six-column deal table for a title-and-stage line. The
 * three columns that go (Contact, Owner, Expected close) are rehomed onto a
 * second muted line per row at sm+ rather than deleted: this is the only place
 * an account's pipeline is visible in one list.
 *
 * The dot reuses `dealStageDotClass` — the same per-stage scale the pipeline
 * board draws — rather than inventing a second colour language for stages.
 *
 * Server component. The CALLER owns the visibility decision (plugin flag AND
 * role); this renders whatever it is handed.
 */
import Link from "next/link";
import type { BoardDeal } from "@/lib/crm/deals";
import { dealStageDotClass, dealStageLabel } from "@/lib/crm/constants";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export function DealsList({
  deals,
  currency,
  empty,
}: {
  deals: BoardDeal[];
  currency: string;
  /** Shown when the account has no deals — an empty state is still an answer. */
  empty: string;
}) {
  if (deals.length === 0) {
    return (
      <p className="text-[12.5px] leading-[1.5] text-muted-foreground">
        {empty}{" "}
        <Link href="/deals" className="font-bold text-foreground hover:underline">
          Open the pipeline
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-[9px]">
      {deals.map((d) => {
        const lost = d.stage === "lost";
        const context = [
          d.customerName ?? "—",
          d.ownerName ?? "Unassigned",
          d.expectedCloseAt ? `closes ${formatDate(d.expectedCloseAt)}` : null,
        ].filter(Boolean) as string[];
        return (
          <div key={d.id} className="flex flex-col gap-[2px]">
            <div className="flex items-baseline justify-between gap-3">
              <Link
                href={`/deals/${d.id}`}
                className={cn(
                  "min-w-0 truncate text-[12.5px] font-bold hover:underline",
                  lost ? "text-muted-foreground line-through" : "text-foreground",
                )}
              >
                {d.title}
              </Link>
              <span className="inline-flex shrink-0 items-center gap-[6px] text-[11.5px] font-bold text-label">
                <span className={cn("size-1.5 rounded-full", dealStageDotClass(d.stage))} aria-hidden />
                {dealStageLabel(d.stage)}
                {d.value ? ` · ${formatCurrency(d.value, currency, 0)}` : ""}
              </span>
            </div>
            <span className="hidden truncate text-[11px] text-muted-foreground sm:block">
              {context.join(" · ")}
            </span>
          </div>
        );
      })}
    </div>
  );
}
