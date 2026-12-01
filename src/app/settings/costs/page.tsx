import { requirePageUser } from "@/lib/session";
import { costCoverage, COST_OF_GOODS_ENABLED, COST_OF_GOODS_DISABLED_REASON } from "@/lib/billing/costs";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CostImporter } from "@/components/costs/cost-importer";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

export default async function CostsPage() {
  if (!(await isPluginEnabled("store"))) return <PluginDisabled title="Product costs" name="Online store" />;
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage product costs.
      </div>
    );
  }

  // The page still exists and still explains itself. Deleting it would leave a
  // bookmarked link 404ing and no record of WHY the feature went away, which is
  // how a deliberate decision turns into a mystery six months later.
  if (!COST_OF_GOODS_ENABLED) {
    return (
      <div>
        <PageHeader title="Product costs" description="Turned off for now." />
        <div className="grid max-w-2xl gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Why this is off</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>{COST_OF_GOODS_DISABLED_REASON}</p>
              <p>
                Margin figures across the CRM stay blank until then. A blank margin asks a question; a wrong one gets
                believed — and with costs loaded today, the products that ship as free accessories would report heavy
                losses while working exactly as intended.
              </p>
              <p>
                Nothing has been lost: the importer, the CSV parser and any costs already stored are untouched. This
                turns back on once margins attribute a free line&rsquo;s cost to the order that carried it.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const cov = await costCoverage();
  const pct = cov.products > 0 ? Math.round((cov.withCost / cov.products) * 100) : 0;

  return (
    <div>
      <PageHeader
        title="Product costs"
        description="Import cost of goods per product to unlock gross-profit and margin figures across the CRM. Spend stays ex-VAT."
      />
      <div className="grid max-w-2xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Coverage</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">
              <span className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{cov.withCost}</span>{" "}
              <span className="text-muted-foreground">of {cov.products} products have a cost ({pct}%).</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Import costs (CSV)</CardTitle>
          </CardHeader>
          <CardContent>
            <CostImporter />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
