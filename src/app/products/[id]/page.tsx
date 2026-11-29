import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine, RiBox3Line, RiChat1Line, RiInformationLine, RiMoneyDollarCircleLine, RiPriceTag3Line, RiRefreshLine, RiStackLine } from "@/lib/icons/remix-shim";
import { getProductProfile } from "@/lib/analytics/product-profile";
import { productPriceSpread } from "@/lib/analytics/pricing";
import { getProductCommunicationThread } from "@/lib/analytics/product-communication";
import { storeCurrency } from "@/lib/analytics/queries";
import { requireCommerceUser } from "@/lib/session";
import { credentialsStatus } from "@/lib/settings";
import { atLeastRole } from "@/lib/roles";
import { listSegments } from "@/lib/segments/service";
import { slugify } from "@/lib/segments/templates";
import { isEmailConfigured } from "@/lib/messaging";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { StatCard } from "@/components/tremor/stat";
import { AreaChart } from "@/components/tremor/area-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";
import { ClientCommunicationTab } from "@/components/products/client-communication-tab";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

const DUE_CLASS: Record<string, string> = {
  overdue: "border-rose-500 text-rose-600",
  due_soon: "border-amber-500 text-amber-600",
  coming_up: "border-sky-500 text-sky-600",
};

export default async function ProductProfilePage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("commerce"))) return <PluginDisabled title="Product" name="Commerce analytics" />;
  const productId = Number((await params).id);
  if (!Number.isInteger(productId)) notFound();

  const [profile, currency, currentUser, creds, segments, emailReady, priceSpread] = await Promise.all([
    getProductProfile(productId),
    storeCurrency(),
    requireCommerceUser(),
    credentialsStatus(),
    listSegments(),
    isEmailConfigured(),
    productPriceSpread(productId),
  ]);
  if (!profile) notFound();

  const { summary: s, basics, topBuyers, recentOrders, crossSell, trend } = profile;
  const repeatRate = s.buyersCount > 0 ? Math.round((s.repeatBuyersCount / s.buyersCount) * 100) : 0;
  const initialThread =
    topBuyers.length > 0 ? await getProductCommunicationThread(productId, topBuyers[0].customerKey) : null;
  const canSend = atLeastRole(currentUser?.role, "sales");
  const productDueSegmentSlug = `product-due-${slugify(s.name ?? `product-${s.productId}`)}-${s.productId}`;
  const productDueSegmentId = segments.find((segment) => segment.slug === productDueSegmentSlug)?.id ?? null;

  return (
    <div className="space-y-6">
      <SetBreadcrumb label={s.name ?? `Product #${s.productId}`} />
      <div>
        <Link
          href="/products"
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <RiArrowLeftLine className="size-4" /> Products
        </Link>
        <div className="flex items-start gap-4">
          {basics.imageUrl ? (
            // Woo product image URL comes straight from the synced raw payload
            // (store media is public). Plain <img> — no next/image remote config.
            // eslint-disable-next-line @next/next/no-img-element -- Woo store media URL, arbitrary remote host
            <img
              src={basics.imageUrl}
              alt={s.name ?? `Product #${s.productId}`}
              className="size-16 shrink-0 rounded-lg border bg-muted/20 object-cover sm:size-20"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <PageHeader
              title={s.name ?? `#${s.productId}`}
              description={[s.brand, s.sku ? `SKU ${s.sku}` : null, `#${s.productId}`].filter(Boolean).join(" · ")}
            />
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RiInformationLine className="size-4 text-muted-foreground" /> Basic product info
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <RiMoneyDollarCircleLine className="size-3.5" /> Price
              </div>
              <div className="mt-2 text-sm font-medium">
                {basics.price != null ? formatCurrency(basics.price, currency) : "—"}
              </div>
              {basics.regularPrice != null && basics.regularPrice !== basics.price ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  Regular {formatCurrency(basics.regularPrice, currency)}
                </div>
              ) : null}
            </div>

            <div className="rounded-xl border bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <RiStackLine className="size-3.5" /> Stock left
              </div>
              <div className="mt-2 text-sm font-medium">
                {basics.stockQuantity != null ? `${formatNumber(basics.stockQuantity)} units` : "Not available"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {basics.stockStatus ? basics.stockStatus.replace(/_/g, " ") : "Woo stock status not synced"}
              </div>
            </div>

            <div className="rounded-xl border bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <RiPriceTag3Line className="size-3.5" /> Categories
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {basics.categories.length > 0 ? (
                  basics.categories.map((category) => (
                    <Link key={category.id} href={`/products/category/${category.id}`} className="inline-flex">
                      <Badge variant="outline" className="hover:bg-muted/50">
                        {category.name}
                      </Badge>
                    </Link>
                  ))
                ) : (
                  <span className="text-sm text-muted-foreground">No categories synced</span>
                )}
              </div>
            </div>

            <div className="rounded-xl border bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <RiRefreshLine className="size-3.5" /> Woo sync
              </div>
              <div className="mt-2 text-sm font-medium">{basics.status ?? "Unknown status"}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {basics.syncedAt ? `Last synced ${formatDate(basics.syncedAt)}` : "Sync time unavailable"}
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Short description</h3>
              <p className="text-sm leading-6 text-muted-foreground">
                {basics.shortDescription ?? basics.description ?? "No short WooCommerce product description is available yet."}
              </p>
            </div>
            <div className="rounded-xl border border-dashed p-4">
              <div className="text-sm font-medium">Inventory note</div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {basics.manageStock === true
                  ? basics.stockQuantity != null
                    ? `WooCommerce is tracking stock for this product and currently reports ${formatNumber(basics.stockQuantity)} units remaining.`
                    : "WooCommerce is tracking stock for this product, but no quantity was returned in the latest sync."
                  : "This product is not currently using WooCommerce managed stock, so the page can only show availability if Woo exposes a stock status."}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Revenue (ex-VAT)" value={formatCurrency(s.revenue, currency)} accentClass="before:bg-emerald-500" />
        <StatCard label="Units sold" value={formatNumber(s.unitsSold)} accentClass="before:bg-blue-500" />
        <StatCard label="Buyers" value={formatNumber(s.buyersCount)} accentClass="before:bg-violet-500" />
        <StatCard label="Repeat rate" value={`${repeatRate}%`} sub={`${formatNumber(s.repeatBuyersCount)} repeat`} accentClass="before:bg-amber-500" />
        <StatCard label="Reorder cycle" value={s.medianCycleDays != null ? `${Math.round(s.medianCycleDays)}d` : "—"} sub="median" accentClass="before:bg-sky-500" />
        <StatCard label="Margin" value={s.marginPct != null ? `${s.marginPct}%` : "—"} sub={s.cost != null ? `cost ${formatCurrency(s.cost, currency)}` : "no cost set"} accentClass="before:bg-fuchsia-500" />
        {/* What clinics actually pay per unit. The MEDIAN leads, not the mean:
            one bulk-discounted account moves the mean and the median is the
            price most clinics really see. Free/promotional lines are excluded
            upstream, so this is not dragged toward zero by "buy 4 get 1 free". */}
        <StatCard
          label="Typical price paid"
          value={priceSpread ? formatCurrency(priceSpread.medianPaid, currency, 2) : "—"}
          sub={
            priceSpread
              ? `${formatCurrency(priceSpread.minPaid, currency, 2)}–${formatCurrency(priceSpread.maxPaid, currency, 2)} across ${formatNumber(priceSpread.clinics)} clinics`
              : "no priced sales"
          }
          accentClass="before:bg-teal-500"
        />
      </div>

      <Tabs defaultValue="overview" className="gap-4">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="client-communication" className="gap-2">
            <RiChat1Line className="size-4" />
            Customer communication
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Units sold — last 12 months</CardTitle>
            </CardHeader>
            <CardContent>
              {/* valueFormatter omitted on purpose: AreaChart is a client component and
                  a function prop can't cross the server→client boundary. Its default
                  (formatNumber from @/lib/format) is identical, so we rely on it. */}
              <AreaChart data={trend.map((t) => ({ x: t.x, y: t.units }))} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <RiBox3Line className="size-4 text-muted-foreground" /> Top buyers
                </CardTitle>
              </CardHeader>
              <CardContent>
                {topBuyers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No buyers yet.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Customer</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead className="text-right">Spent (ex-VAT)</TableHead>
                        <TableHead className="text-right">Orders</TableHead>
                        <TableHead>Last</TableHead>
                        <TableHead>Reorder</TableHead>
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
                          <TableCell className="text-right tabular-nums">{b.timesPurchased}</TableCell>
                          <TableCell className="text-muted-foreground">{formatRelative(b.lastPurchasedAt)}</TableCell>
                          <TableCell>
                            {b.dueStatus && b.dueStatus !== "not_yet" && b.dueStatus !== "unknown" ? (
                              productDueSegmentId ? (
                                <Link href={`/segments/${productDueSegmentId}`} className="inline-flex">
                                  <Badge variant="outline" className={DUE_CLASS[b.dueStatus] ?? ""}>
                                    {b.dueStatus.replace("_", " ")}
                                  </Badge>
                                </Link>
                              ) : (
                                <Badge variant="outline" className={DUE_CLASS[b.dueStatus] ?? ""}>
                                  {b.dueStatus.replace("_", " ")}
                                </Badge>
                              )
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Often bought together</CardTitle>
              </CardHeader>
              <CardContent>
                {crossSell.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No affinity data.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {crossSell.map((x) => (
                      <li key={x.productId} className="flex items-center justify-between gap-2 text-sm">
                        <Link href={`/products/${x.productId}`} className="min-w-0 truncate hover:underline">
                          {x.name ?? `#${x.productId}`}
                        </Link>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {x.lift != null ? `${x.lift.toFixed(1)}×` : ""} · {formatNumber(x.pairCount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent orders</CardTitle>
            </CardHeader>
            <CardContent>
              {recentOrders.length === 0 ? (
                <p className="text-sm text-muted-foreground">No orders yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Line total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentOrders.map((o) => (
                      <TableRow key={o.orderId}>
                        <TableCell className="font-medium">#{o.number ?? o.orderId}</TableCell>
                        <TableCell className="text-muted-foreground">{formatRelative(o.date)}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{o.status ?? "—"}</Badge>
                        </TableCell>
                        <TableCell>
                          {o.customerKey ? (
                            <Link href={`/contacts/${encodeURIComponent(o.customerKey)}`} className="hover:underline">
                              {o.customerName}
                            </Link>
                          ) : (
                            o.customerName
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatNumber(o.qty)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCurrency(o.total, currency)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="client-communication">
          <ClientCommunicationTab
            productId={productId}
            productName={s.name ?? `Product #${s.productId}`}
            buyers={topBuyers}
            initialThread={
              initialThread
                ? {
                    customer: initialThread.customer,
                    messages: initialThread.messages.map((message) => ({
                      ...message,
                      createdAt: message.createdAt ? message.createdAt.toISOString() : null,
                    })),
                  }
                : null
            }
            twilioConfigured={creds.twilioConfigured}
            emailConfigured={emailReady}
            aiConfigured={Boolean(creds.anthropicApiKey || creds.aiGatewayConfigured)}
            canSend={canSend}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
