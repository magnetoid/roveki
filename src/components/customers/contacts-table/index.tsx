"use client";

/**
 * The contacts table itself: sorting, selection, the row shell, and the
 * paging footer. The cells, the column registry and the visibility context are
 * siblings — this file is what arranges them.
 *
 * Split from one 809-line file (ADR 0025) on the seams it already had.
 */
import { useMemo } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { ArrowUpDownIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { useContactsSelection } from "@/components/customers/contacts-selection";
import { RemoveMemberButton } from "@/components/segments/manual-members";
import { MetricHint } from "@/components/metric-hint";
import { useStoreOn } from "@/components/plugins-provider";
import { STORE_CONTACT_COLUMNS, withoutStore } from "@/lib/store/visibility";
import { toNumber } from "@/lib/format";
import type { CustomerListRow } from "@/lib/analytics/queries";
import { identity } from "./cells";
import { COLUMNS, type CellContext } from "./columns";
import { useColumns } from "./columns-context";

export { ContactsColumnsProvider, ColumnsButton } from "./columns-context";

export function ContactsTable({
  rows,
  currency,
  colSpanWhenEmpty,
  removeFromSegmentId,
  emptyMessage,
}: {
  rows: CustomerListRow[];
  currency: string;
  colSpanWhenEmpty?: number;
  /** When set (a manual segment's id), each row gets a trailing remove-from-
   * segment button. A serializable prop — not a render callback — because the
   * segment page is a server component (function props can't cross the RSC
   * boundary). */
  removeFromSegmentId?: number;
  /** Override the empty-state copy (the default assumes the store-wide list). */
  emptyMessage?: string;
}) {
  const { visible } = useColumns();
  const storeOn = useStoreOn();
  // Null on screens that render this table without a selection provider — the
  // segment members list, for one, which has its own per-row remove button and
  // no bulk actions to offer.
  const sel = useContactsSelection();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const curSort = params.get("sort") ?? (storeOn ? "totalSpent" : "last_contacted"); // matches the list's default
  const curDir = params.get("dir") === "asc" ? "asc" : "desc";

  function sortBy(sortKey: string) {
    const next = new URLSearchParams(params.toString());
    // First click on a new column sorts high→low; clicking the active column flips.
    const dir = curSort === sortKey ? (curDir === "desc" ? "asc" : "desc") : "desc";
    next.set("sort", sortKey);
    next.set("dir", dir);
    next.delete("page"); // re-sort returns to page 1
    router.push(`${pathname}?${next.toString()}`);
  }

  const shownCols = useMemo(
    () => withoutStore(COLUMNS, (c) => c.key, STORE_CONTACT_COLUMNS, storeOn).filter((c) => visible.has(c.key)),
    [visible, storeOn],
  );

  // Scale for the spend bars. Recomputed per page, which is exactly the scope
  // the bar claims to describe.
  const cellCtx = useMemo<CellContext>(
    () => ({ maxSpent: rows.reduce((m, r) => Math.max(m, toNumber(r.totalSpent) ?? 0), 0) }),
    [rows],
  );

  const pageKeys = useMemo(() => rows.map((r) => r.customerKey), [rows]);
  const allOnPageSelected = sel != null && pageKeys.length > 0 && pageKeys.every((k) => sel.selected.has(k));
  // Extra leading/trailing columns the empty row has to span.
  const extraCols = (sel ? 1 : 0) + (removeFromSegmentId != null ? 1 : 0);

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            {sel ? (
              <TableHead className="w-9">
                <Checkbox
                  checked={allOnPageSelected}
                  onCheckedChange={() => (allOnPageSelected ? sel.clear() : sel.replace(pageKeys))}
                  aria-label={allOnPageSelected ? "Clear selection" : "Select every contact on this page"}
                />
              </TableHead>
            ) : null}
            {shownCols.map((c) => {
              const labelNode = c.help ? <MetricHint label={c.label} help={c.help} /> : <span>{c.label}</span>;
              if (!c.sortKey) {
                return (
                  <TableHead key={c.key} className={c.thClass}>
                    {labelNode}
                  </TableHead>
                );
              }
              const active = curSort === c.sortKey;
              return (
                <TableHead key={c.key} className={c.thClass}>
                  <span className="inline-flex items-center gap-1">
                    {labelNode}
                    <button
                      type="button"
                      onClick={() => sortBy(c.sortKey!)}
                      aria-label={`Sort by ${c.label} ${active && curDir === "desc" ? "ascending" : "descending"}`}
                      className={`rounded p-0.5 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 ${active ? "text-foreground" : "text-muted-foreground/50"}`}
                    >
                      {active ? (
                        curDir === "asc" ? <ChevronUpIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />
                      ) : (
                        <ArrowUpDownIcon className="size-3.5" />
                      )}
                    </button>
                  </span>
                </TableHead>
              );
            })}
            {removeFromSegmentId != null ? <TableHead className="w-10" /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={(colSpanWhenEmpty ?? shownCols.length) + extraCols}
                className="h-24 text-center text-muted-foreground"
              >
                {emptyMessage ?? "No customers. Sync your store and recompute analytics."}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => (
              <TableRow key={r.customerKey} data-selected={sel?.selected.has(r.customerKey) || undefined}>
                {sel ? (
                  <TableCell className="w-9">
                    <Checkbox
                      checked={sel.selected.has(r.customerKey)}
                      onCheckedChange={() => sel.toggle(r.customerKey)}
                      aria-label={`Select ${identity(r).title}`}
                    />
                  </TableCell>
                ) : null}
                {shownCols.map((c) => (
                  <TableCell key={c.key} className={c.tdClass}>
                    {c.cell(r, currency, cellCtx)}
                  </TableCell>
                ))}
                {removeFromSegmentId != null ? (
                  <TableCell className="text-right">
                    <RemoveMemberButton segmentId={removeFromSegmentId} customerKey={r.customerKey} />
                  </TableCell>
                ) : null}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

