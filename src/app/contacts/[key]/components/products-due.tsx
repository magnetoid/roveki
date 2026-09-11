import Link from "next/link";
import { Panel } from "@/components/briefing/primitives";
import { MiniTable } from "@/components/briefing/rows";
import type { Tone } from "@/components/briefing/tone";
import type { ProfileProduct } from "@/lib/crm/customer-profile";

const DAY = 86_400_000;

/** Whole days between now and a timestamp. Positive = in the past. */
function daysAgo(value: string | null, todayMs: number): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return null;
  return Math.round((todayMs - t) / DAY);
}

const RANK: Record<string, number> = { overdue: 0, due_soon: 1, coming_up: 2 };

/**
 * Which products are actually due, and how late each one is.
 *
 * The 360 already knew each product's own cycle; what it never said was how far
 * past it any of them were. "Due soon" is a band — "8 days late" is a reason to
 * pick up the phone, and it is the number the brief at the top of the page is
 * quoting.
 *
 * Only products bought twice or more appear: one purchase is not a cadence, and
 * a predicted interval drawn from a single order is a guess the table would be
 * presenting as a measurement.
 */
export function ProductsDue({
  products,
  orderCount,
  todayMs,
}: {
  products: ProfileProduct[];
  orderCount: number;
  todayMs: number;
}) {
  const withCadence = products.filter((p) => (p.intervalsCount ?? 0) >= 2);

  const rows = withCadence
    .map((p) => {
      const late = p.predictedNextAt ? daysAgo(p.predictedNextAt, todayMs) : null;
      return { p, late };
    })
    .sort((a, b) => {
      const ra = RANK[a.p.dueStatus ?? ""] ?? 9;
      const rb = RANK[b.p.dueStatus ?? ""] ?? 9;
      if (ra !== rb) return ra - rb;
      return (b.late ?? -Infinity) - (a.late ?? -Infinity);
    });

  const shown = rows.slice(0, 6);

  return (
    <Panel
      title="Products due to reorder"
      caption={
        withCadence.length > 0
          ? `Each product's own cycle, from this contact's ${orderCount} order${orderCount === 1 ? "" : "s"}.`
          : "Per-product cycles need a product bought more than once."
      }
      action={
        rows.length > shown.length ? (
          <Link href="?tab=products" className="text-[12.5px] font-bold hover:underline">
            All {rows.length} →
          </Link>
        ) : null
      }
    >
      <MiniTable
        columns={[
          { key: "product", label: "Product" },
          { key: "every", label: "Every", align: "right", width: "88px" },
          { key: "last", label: "Last bought", align: "right", width: "108px" },
          { key: "status", label: "Status", align: "right", width: "110px" },
        ]}
        rows={shown.map(({ p, late }) => {
          const overdue = p.dueStatus === "overdue" && late != null && late > 0;
          const dueSoon = p.dueStatus === "due_soon" || p.dueStatus === "coming_up";
          const tone: Tone | undefined = overdue ? "risk" : dueSoon ? "warn" : undefined;
          const bought = daysAgo(p.lastPurchasedAt, todayMs);
          const interval = p.medianIntervalDays != null ? Math.round(Number(p.medianIntervalDays)) : null;
          return {
            key: String(p.productId),
            tone,
            cells: [
              <span key="n">
                <span className="block">{p.productName ?? `#${p.productId}`}</span>
                {p.brand ? (
                  <span className="mt-[1px] block text-[11.5px] font-normal text-muted-foreground">{p.brand}</span>
                ) : null}
              </span>,
              interval != null ? `${interval} days` : "—",
              bought != null ? (bought <= 0 ? "today" : `${bought} days ago`) : "—",
              overdue
                ? `${late} days late`
                : dueSoon && late != null
                  ? late > 0
                    ? `${late} days late`
                    : `due in ${Math.abs(late)} days`
                  : "on track",
            ],
          };
        })}
        empty="Not enough repeat purchases yet to establish per-product cadence (needs a product bought 2+ times)."
      />
    </Panel>
  );
}
