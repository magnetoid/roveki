import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ClinicProductPrice } from "@/lib/analytics/pricing";

/**
 * What this clinic actually pays, against what everyone else pays.
 *
 * Deliberately shows the market rate beside their rate rather than only the
 * variance: a percentage on its own invites an argument, whereas "you pay £62,
 * the usual rate is £68" is a fact both sides can check. Free and promotional
 * lines are excluded upstream — a "buy 4 get 1 free" unit is not a price, and
 * including it would show every clinic paying far below the going rate.
 */
export function PricingCard({ rows, currency }: { rows: ClinicProductPrice[]; currency: string }) {
  if (!rows.length) return null;

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">What they pay</CardTitle>
        <CardDescription>
          The price this clinic actually gets per unit, against the average across every clinic that buys the same
          thing. Promotional and free lines are left out, and only products they have bought more than once are
          shown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Product</th>
                <th className="py-2 pr-3 text-right font-medium">They pay</th>
                <th className="py-2 pr-3 text-right font-medium">Usual</th>
                <th className="py-2 pr-3 text-right font-medium">Difference</th>
                <th className="py-2 text-right font-medium">Units</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cheaper = r.variancePct < 0;
                const notable = Math.abs(r.variancePct) >= 5;
                return (
                  <tr key={r.productId} className="border-b last:border-0">
                    <td className="py-2 pr-3">{r.name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatCurrency(r.avgPaid, currency, 2)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                      {formatCurrency(r.marketAvg, currency, 2)}
                    </td>
                    <td
                      className={cn(
                        "py-2 pr-3 text-right tabular-nums",
                        !notable
                          ? "text-muted-foreground"
                          : cheaper
                            ? "text-amber-600 dark:text-amber-500"
                            : "text-emerald-600 dark:text-emerald-500",
                      )}
                    >
                      {/* Sign spelled out: "-11%" alone reads as a discount to
                          one person and a shortfall to another. */}
                      {notable
                        ? `${cheaper ? "−" : "+"}${Math.abs(r.variancePct).toFixed(0)}% ${cheaper ? "below" : "above"}`
                        : "about usual"}
                    </td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">{r.units}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
