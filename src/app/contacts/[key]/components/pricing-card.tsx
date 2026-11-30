import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base">What they pay</CardTitle>
        <CardDescription>
          The price this clinic actually gets per unit, against the average across every clinic that buys the same
          thing. Promotional and free lines are left out, and only products they have bought more than once are
          shown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">They pay</TableHead>
              <TableHead className="text-right">Usual</TableHead>
              <TableHead className="text-right">Difference</TableHead>
              <TableHead className="text-right">Units</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const cheaper = r.variancePct < 0;
              const notable = Math.abs(r.variancePct) >= 5;
              return (
                <TableRow key={r.productId}>
                  <TableCell className="whitespace-normal">{r.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(r.avgPaid, currency, 2)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {formatCurrency(r.marketAvg, currency, 2)}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "text-right tabular-nums",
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
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{r.units}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
