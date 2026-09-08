import { StatCard } from "@/components/tremor/stat";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProductMarginsPanel } from "@/components/customers/product-margins-panel";
import { formatCurrency } from "@/lib/format";
import type { ProductMargin, ProfileProfitability } from "@/lib/crm/customer-profile";

export function ProfitabilityCards({
  profitability,
  productMargins,
  currency,
}: {
  profitability: ProfileProfitability | null;
  productMargins: ProductMargin[];
  currency: string;
}) {
  return profitability ? (
    <>
      <div className="dc-stagger mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <StatCard
          label="Gross profit (lifetime)"
          value={formatCurrency(profitability.grossProfit, currency)}
          accentClass="before:bg-emerald-500"
          sub={
            profitability.coverage < 0.999
              ? `${Math.round(profitability.coverage * 100)}% of order lines costed`
              : undefined
          }
        />
        <StatCard
          label="Net profit"
          value={formatCurrency(profitability.netProfit, currency)}
          sub={
            profitability.refundsTotal > 0
              ? // The deducted figure is the ex-VAT share of the refunds — showing the
                // inc-VAT total here made the arithmetic look wrong next to the value.
                `after ${formatCurrency(profitability.refundsExVat, currency)} refunds (ex-VAT)`
              : "after refunds"
          }
        />
        <StatCard
          label="Avg margin"
          value={profitability.marginPct != null ? `${profitability.marginPct.toFixed(1)}%` : "—"}
        />
        <StatCard
          label="Discounts given"
          value={formatCurrency(profitability.discountsTotal, currency)}
        />
        <StatCard
          label="Shipping collected"
          value={formatCurrency(profitability.shippingCollected, currency)}
          sub="charged to customers (not a cost)"
        />
      </div>
      {productMargins.length > 0 ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle className="text-base">Product profitability</CardTitle>
          </CardHeader>
          <CardContent>
            <ProductMarginsPanel productMargins={productMargins} currency={currency} />
          </CardContent>
        </Card>
      ) : null}
    </>
  ) : (
    <p className="mt-3 text-xs text-muted-foreground">
      Load product costs (Settings → Product costs) to see gross profit &amp; margin.
    </p>
  );
}
