import { Panel } from "@/components/briefing/primitives";
import { ColumnBars } from "@/components/briefing/bars";
import { formatCurrency } from "@/lib/format";
import { quarterCaption } from "@/lib/crm/contact-brief";
import type { QuarterSpend } from "@/lib/crm/contact-context";

/**
 * Five quarters of spend, so the lifetime figures above have a direction.
 *
 * The in-progress quarter is drawn at its ACTUAL height — a pro-rated bar would
 * be a projection wearing the costume of a measurement — while the caption above
 * does the pro-rating and says it is doing it. It is toned as a risk only when
 * the projection is genuinely below the last full quarter.
 *
 * Hidden entirely when fewer than two quarters have any spend: one bar is not a
 * trend, and an axis of zeros invites the reader to read a collapse into an
 * account that simply started last month.
 */
export function SpendByQuarter({ quarters, currency }: { quarters: QuarterSpend[]; currency: string }) {
  const withSpend = quarters.filter((q) => q.total > 0).length;
  if (withSpend < 2) return null;

  const caption = quarterCaption(quarters);
  const cur = quarters[quarters.length - 1];
  const prev = quarters[quarters.length - 2];
  const projected = cur.inProgress ? cur.total / Math.max(cur.elapsedShare, 0.08) : cur.total;
  const behind = prev.total > 0 && projected < prev.total * 0.95;

  const bars = quarters.map((q, i) => ({
    key: q.key,
    label: q.label,
    value: q.total,
    title: `${q.label}: ${formatCurrency(q.total, currency)} ex-VAT${q.inProgress ? " so far" : ""}`,
    // Older quarters recede; the last full quarter is the reference the current
    // one is being read against, so it keeps full weight.
    tone: q.inProgress ? (behind ? ("risk" as const) : ("info" as const)) : i === quarters.length - 2 ? ("info" as const) : ("muted" as const),
  }));

  return (
    <Panel
      title="Spend by quarter"
      caption={caption ?? "Ex-VAT, net of refunds — the same basis as lifetime spend above."}
    >
      <ColumnBars bars={bars} height={104} format={(n) => formatCurrency(n, currency)} />
      {caption ? (
        <p className="mt-3 text-[11.5px] text-muted-foreground">
          Ex-VAT and net of refunds, folded across any merged duplicates — the same basis as lifetime spend above.
        </p>
      ) : null}
    </Panel>
  );
}
