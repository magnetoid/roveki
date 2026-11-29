import Link from "next/link";
import { requireCommerceUser } from "@/lib/session";
import { listProducts, listCategoryReplenishment, storeCurrency } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PrintButton } from "@/components/print-button";
import { MetricHint } from "@/components/metric-hint";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

/** Render a median cycle with its IQR and sample-size (confidence). */
function cycle(median: string | null, p25: string | null, p75: string | null, n: number) {
  if (median == null || n === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  const m = Number(median);
  // Low confidence on a small sample OR an implausibly short cycle (e.g. several
  // orders placed minutes apart in a flash sale produce a ~0-day "cycle").
  const low = n < 5 || m < 1;
  return (
    <div className="flex items-center gap-2">
      <span className="tabular-nums font-medium">{m < 1 ? "<1d" : `${Math.round(m)}d`}</span>
      {p25 && p75 ? (
        <span className="text-xs text-muted-foreground">
          IQR {Math.round(Number(p25))}–{Math.round(Number(p75))}
        </span>
      ) : null}
      <Badge variant={low ? "outline" : "secondary"} className={low ? "border-amber-500 text-amber-600" : ""}>
        n={n}
      </Badge>
    </div>
  );
}

type CategoryRow = Awaited<ReturnType<typeof listCategoryReplenishment>>[number];

/** One category rendered as an info square: title + reorder cadence headline
 * with buyers / repeat / revenue stats beneath. Clickable through to the
 * category detail. */
function CategoryCard({ c, currency }: { c: CategoryRow; currency: string }) {
  const m = c.medianCycleDays == null ? null : Number(c.medianCycleDays);
  const n = c.intervalsCount;
  const low = m == null || n < 5 || m < 1;
  const repeat = c.buyersCount > 0 ? c.repeatBuyersCount / c.buyersCount : 0;
  return (
    <Link
      href={`/products/category/${c.categoryId}`}
      className="group flex flex-col rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <h3 className="font-medium leading-tight group-hover:underline">{c.name ?? `#${c.categoryId}`}</h3>
        <Badge variant={low ? "outline" : "secondary"} className={low ? "shrink-0 border-amber-500 text-amber-600" : "shrink-0"}>
          n={n}
        </Badge>
      </div>
      <div className="mb-4">
        <div className="text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums">
          {m == null ? "—" : m < 1 ? "<1d" : `${Math.round(m)}d`}
        </div>
        <div className="text-xs text-muted-foreground">
          median reorder cycle
          {c.p25CycleDays && c.p75CycleDays
            ? ` · IQR ${Math.round(Number(c.p25CycleDays))}–${Math.round(Number(c.p75CycleDays))}d`
            : ""}
        </div>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t pt-3 text-center">
        <div>
          <div className="text-sm font-medium tabular-nums">{formatNumber(c.buyersCount)}</div>
          <div className="text-11 text-muted-foreground">Buyers</div>
        </div>
        <div>
          <div className="text-sm font-medium tabular-nums">{formatPercent(repeat)}</div>
          <div className="text-11 text-muted-foreground">Repeat</div>
        </div>
        <div>
          <div className="text-sm font-medium tabular-nums">{formatCurrency(c.revenue, currency)}</div>
          <div className="text-11 text-muted-foreground">Revenue</div>
        </div>
      </div>
    </Link>
  );
}

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await isPluginEnabled("commerce"))) return <PluginDisabled title="Products" name="Commerce analytics" />;
  await requireCommerceUser(); // deactivated users keep a valid cookie — don't render data
  const sp = await searchParams;
  const categoryId = typeof sp.category === "string" ? Number(sp.category) : undefined;

  const [categories, products, currency] = await Promise.all([
    listCategoryReplenishment(),
    listProducts({ categoryId }),
    storeCurrency(),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Products"
        description="Time your outreach with per-product reorder cycles, repeat rates and revenue. Small sample counts (n) mean lower confidence; revenue is ex-VAT."
      >
        <PrintButton title="Products" />
      </PageHeader>

      <section>
        <div className="mb-3 flex items-center gap-1.5">
          <h2 className="text-sm font-medium text-muted-foreground">Category cadence</h2>
          <MetricHint label="" help={METRIC_HELP.medianCycle} />
        </div>
        {categories.length === 0 ? (
          <div className="rounded-md border p-8 text-center text-sm text-muted-foreground">
            No category data yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {categories.map((c) => (
              <CategoryCard key={c.categoryId} c={c} currency={currency} />
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Product cadence</h2>
          <div className="flex flex-wrap gap-1">
            <Button size="xs" variant={!categoryId ? "secondary" : "ghost"} render={<Link href="/products" />}>
              All
            </Button>
            {categories.map((c) => (
              <Button
                key={c.categoryId}
                size="xs"
                variant={categoryId === c.categoryId ? "secondary" : "ghost"}
                render={<Link href={`/products?category=${c.categoryId}`} />}
              >
                {c.name ?? `#${c.categoryId}`}
              </Button>
            ))}
          </div>
        </div>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead><MetricHint label="Product" help={METRIC_HELP.productName} /></TableHead>
                <TableHead><MetricHint label="Brand" help={METRIC_HELP.brand} /></TableHead>
                <TableHead className="text-right"><MetricHint label="Buyers" help={METRIC_HELP.buyers} /></TableHead>
                <TableHead className="text-right"><MetricHint label="Repeat" help={METRIC_HELP.repeatBuyers} /></TableHead>
                <TableHead className="text-right"><MetricHint label="Revenue (ex-VAT)" help={METRIC_HELP.revenue} /></TableHead>
                <TableHead><MetricHint label="Median reorder cycle" help={METRIC_HELP.medianCycle} /></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    No products. Sync your store and recompute analytics.
                  </TableCell>
                </TableRow>
              ) : (
                products.map((p) => (
                  <TableRow key={p.productId}>
                    <TableCell>
                      <Link href={`/products/${p.productId}`} className="font-medium hover:underline">
                        {p.name ?? `Discontinued product #${p.productId}`}
                      </Link>
                      <div className="text-xs text-muted-foreground">{p.sku ?? (p.name ? null : "no longer in the catalogue")}</div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{p.brand ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(p.buyersCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(p.repeatBuyersCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(p.revenue, currency)}</TableCell>
                    <TableCell>{cycle(p.medianCycleDays, p.p25CycleDays, p.p75CycleDays, p.intervalsCount)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
