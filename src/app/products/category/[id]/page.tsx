import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { getCategoryProfile } from "@/lib/analytics/category-profile";
import { listProducts, storeCurrency } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { StatCard } from "@/components/tremor/stat";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatNumber } from "@/lib/format";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requireCommerceUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CategoryProfilePage({ params }: { params: Promise<{ id: string }> }) {
  await requireCommerceUser();
  if (!(await isPluginEnabled("commerce"))) return <PluginDisabled title="Category" name="Commerce analytics" />;
  const categoryId = Number((await params).id);
  if (!Number.isInteger(categoryId)) notFound();

  const [profile, products, currency] = await Promise.all([
    getCategoryProfile(categoryId),
    listProducts({ categoryId }),
    storeCurrency(),
  ]);
  if (!profile) notFound();

  const { summary: s, topBuyers } = profile;
  const repeatRate = s.buyersCount > 0 ? Math.round((s.repeatBuyersCount / s.buyersCount) * 100) : 0;

  return (
    <div className="space-y-6">
      <SetBreadcrumb label={s.name ?? `Category #${s.categoryId}`} />
      <div>
        <Link
          href="/products"
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <RiArrowLeftLine className="size-4" /> Products
        </Link>
        <PageHeader
          title={s.name ?? `Category #${s.categoryId}`}
          description={`${formatNumber(s.productCount)} products · category #${s.categoryId}`}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Revenue (ex-VAT)" value={formatCurrency(s.revenue, currency)} accentClass="before:bg-emerald-500" />
        <StatCard label="Units sold" value={formatNumber(s.unitsSold)} accentClass="before:bg-blue-500" />
        <StatCard label="Products" value={formatNumber(s.productCount)} accentClass="before:bg-violet-500" />
        <StatCard label="Buyers" value={formatNumber(s.buyersCount)} accentClass="before:bg-sky-500" />
        <StatCard label="Repeat rate" value={`${repeatRate}%`} sub={`${formatNumber(s.repeatBuyersCount)} repeat`} accentClass="before:bg-amber-500" />
        <StatCard label="Reorder cycle" value={s.medianCycleDays != null ? `${Math.round(s.medianCycleDays)}d` : "—"} sub="median" accentClass="before:bg-fuchsia-500" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Products in this category</CardTitle>
        </CardHeader>
        <CardContent>
          {products.length === 0 ? (
            <p className="text-sm text-muted-foreground">No products.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Brand</TableHead>
                  <TableHead className="text-right">Buyers</TableHead>
                  <TableHead className="text-right">Repeat</TableHead>
                  <TableHead className="text-right">Revenue (ex-VAT)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p) => (
                  <TableRow key={p.productId}>
                    <TableCell>
                      <Link href={`/products/${p.productId}`} className="font-medium hover:underline">
                        {p.name ?? `#${p.productId}`}
                      </Link>
                      <div className="text-xs text-muted-foreground">{p.sku}</div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{p.brand ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(p.buyersCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(p.repeatBuyersCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(p.revenue, currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Top buyers of this category</CardTitle>
        </CardHeader>
        <CardContent>
          {topBuyers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No buyers yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead className="text-right">Spent (ex-VAT)</TableHead>
                  <TableHead className="text-right">Products</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topBuyers.map((b) => (
                  <TableRow key={b.customerKey}>
                    <TableCell>
                      <Link href={`/contacts/${encodeURIComponent(b.customerKey)}`} className="font-medium hover:underline">
                        {b.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(b.qty)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(b.spent, currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.products}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
