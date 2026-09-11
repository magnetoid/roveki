import { StatStrip, type Stat } from "@/components/briefing/primitives";
import { TONE_TEXT } from "@/components/briefing/tone";
import { formatCurrency, formatNumber, toNumber } from "@/lib/format";
import type { ContactContext } from "@/lib/crm/contact-context";
import type { ProfileProfitability, ProfileSummary } from "@/lib/crm/customer-profile";

/**
 * The four numbers that say what kind of account this is.
 *
 * Every cell carries its comparison (ADR 0011): a lifetime total means nothing
 * without the book it sits in, an average order means nothing without the
 * store's, a cycle means nothing without the days since the last order. The
 * previous version of this strip printed four bare figures and a health ring,
 * and the one question a reader actually had — "is that a lot?" — was answered
 * by none of them.
 *
 * Both money cells are ex-VAT, and say so, because `customer_metrics` is ex-VAT
 * while the order totals further down the page are inc-VAT. Two bases on one
 * screen is fine; two bases and no labels is how the profit panels came to
 * disagree.
 */
export function OverviewStats({
  s,
  currency,
  profitability,
  ctx,
}: {
  s: ProfileSummary;
  currency: string;
  profitability: ProfileProfitability | null;
  ctx: Pick<ContactContext, "spendRank" | "rankedContacts" | "storeAov">;
}) {
  const cycle = toNumber(s.medianInterpurchaseDays);
  const recency = toNumber(s.recencyDays);
  const paidOrders = toNumber(s.paidOrdersCount) ?? 0;

  // A rank over a handful of contacts is arithmetic, not a standing. Below the
  // floor the strip says how many orders the total is made of instead.
  const rankable = ctx.spendRank != null && ctx.rankedContacts >= 25;
  const topPct = rankable ? Math.max(1, Math.round((1 - (ctx.spendRank as number)) * 100)) : null;

  const overdue = cycle != null && recency != null && recency > cycle;
  const coverage = profitability?.coverage ?? 1;

  const stats: Stat[] = [
    {
      key: "spend",
      label: "Lifetime spend",
      value: formatCurrency(s.totalSpent, currency),
      sub:
        topPct != null
          ? `ex-VAT · top ${topPct}% of ${formatNumber(ctx.rankedContacts)} contacts`
          : `ex-VAT · across ${formatNumber(paidOrders)} paid order${paidOrders === 1 ? "" : "s"}`,
    },
    {
      key: "aov",
      label: "Avg order",
      value: formatCurrency(s.aov, currency),
      sub:
        ctx.storeAov != null
          ? `ex-VAT · store average ${formatCurrency(ctx.storeAov, currency)}`
          : "ex-VAT · no store average to compare against yet",
    },
    {
      key: "cycle",
      label: "Order cycle",
      value: cycle != null ? `${Math.round(cycle)} days` : "—",
      sub:
        cycle == null ? (
          "Needs two paid orders before a cycle can be measured."
        ) : recency == null ? (
          "No last-order date on file."
        ) : (
          <span className={overdue ? TONE_TEXT.risk : undefined}>
            {Math.round(recency)} days since the last order
          </span>
        ),
    },
    {
      key: "margin",
      label: "Margin",
      value: profitability?.marginPct != null ? `${profitability.marginPct.toFixed(1)}%` : "—",
      sub: profitability ? (
        <>
          {formatCurrency(profitability.grossProfit, currency)} gross
          {coverage < 0.999 ? ` · ${Math.round(coverage * 100)}% of lines costed` : null}
        </>
      ) : (
        "Load product costs in Settings → Product costs to see margin."
      ),
    },
  ];

  return <StatStrip stats={stats} cols={4} />;
}
