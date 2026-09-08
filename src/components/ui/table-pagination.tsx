import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * The one pagination row for offset/page-based lists (contacts, orders, …):
 * summary text on the left, outline Previous/Next on the right. Server-safe —
 * pure links, no client JS.
 */
export const PAGE_SIZES = [25, 50, 100, 200];

export function TablePagination({
  summary,
  prevHref,
  nextHref,
  prevDisabled = false,
  nextDisabled = false,
  pageSize,
  pageSizeHref,
}: {
  summary: React.ReactNode;
  prevHref: string;
  nextHref: string;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  /** Current rows-per-page. Pass with `pageSizeHref` to show the row picker. */
  pageSize?: number;
  /** Link for a given size — the caller owns the URL shape, and must reset the
   * offset (a page-3 offset is meaningless once the page size changes). */
  pageSizeHref?: (size: number) => string;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <div className="flex flex-wrap items-center gap-3">
        <span>{summary}</span>
        {pageSize && pageSizeHref ? (
          <span className="flex items-center gap-1">
            <span className="text-xs">Rows</span>
            {PAGE_SIZES.map((n) => (
              <Link
                key={n}
                href={pageSizeHref(n)}
                className={
                  n === pageSize
                    ? "rounded-md border border-primary bg-primary/5 px-1.5 py-0.5 text-xs font-medium text-foreground"
                    : "rounded-md border border-transparent px-1.5 py-0.5 text-xs hover:bg-muted/50"
                }
              >
                {n}
              </Link>
            ))}
          </span>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={prevDisabled} render={<Link href={prevHref} />}>
          Previous
        </Button>
        <Button variant="outline" size="sm" disabled={nextDisabled} render={<Link href={nextHref} />}>
          Next
        </Button>
      </div>
    </div>
  );
}
