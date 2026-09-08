import Link from "next/link";
import { RiCursorLine } from "@/lib/icons/remix-shim";
import { requireCommerceUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/tremor/stat";
import { AreaChart } from "@/components/tremor/area-chart";
import { BarList } from "@/components/tremor/bar-list";
import { FunnelChart } from "@/components/tremor/funnel-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { getTrackingAnalytics } from "@/lib/crm/tracking";
import { storeCurrency } from "@/lib/analytics/queries";
import { ga4Overview } from "@/lib/ga4/reports";
import { LineChart } from "@/components/tremor/line-chart";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

export default async function WebsiteAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  if (!(await isPluginEnabled("tracking"))) return <PluginDisabled title="Website analytics" name="Tracking & popups" />;
  await requireCommerceUser(); // deactivated users keep a valid cookie — don't render data
  const raw = Number((await searchParams).days);
  const days = [7, 30, 90].includes(raw) ? raw : 30;
  // GA4 enrichment is graceful-off: null (unconfigured or API hiccup) hides the section.
  const [a, ga4, currency] = await Promise.all([getTrackingAnalytics(days), ga4Overview(days), storeCurrency()]);
  const identifiedPct = a.totals.visitors > 0 ? Math.round((a.totals.identified / a.totals.visitors) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website analytics"
        description="See how visitors behave on your site — page and product views, clicks, forms, scroll depth and checkout — with identified visitors linked to their CRM contact."
      >
        <div className="flex gap-1">
          {PERIODS.map((p) => (
            <Link
              key={p.days}
              href={`/analytics/website?days=${p.days}`}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                days === p.days ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {p.label}
            </Link>
          ))}
        </div>
      </PageHeader>

      {a.totals.events === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <RiCursorLine className="size-8 text-muted-foreground" />
            <div className="text-sm font-medium">No website data yet</div>
            <p className="max-w-md text-sm text-muted-foreground">
              Add the one-line tracking snippet to your site and visits will appear here within minutes. No custom WooCommerce code — it
              autocaptures page views, clicks, forms, scroll depth and checkout on its own.
            </p>
            <Link href="/settings/tracking" className="text-sm font-medium text-primary hover:underline">
              Get the snippet → Super Admin · Tracking &amp; popups
            </Link>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Totals */}
          <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Events" value={formatNumber(a.totals.events)} accentClass="before:bg-sky-500" />
            <StatCard label="Page views" value={formatNumber(a.totals.pageviews)} accentClass="before:bg-violet-500" />
            <StatCard label="Visitors" value={formatNumber(a.totals.visitors)} accentClass="before:bg-emerald-500" />
            <StatCard label="Identified" value={`${formatNumber(a.totals.identified)} · ${identifiedPct}%`} accentClass="before:bg-amber-500" />
          </div>
          {/* Authoritative commerce — from synced Woo orders, not the client checkout event. */}
          <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard label="Order revenue" value={`${currency} ${formatNumber(Math.round(a.commerce.revenue))}`} accentClass="before:bg-green-600" />
            <StatCard label="Paid orders" value={formatNumber(a.commerce.paidOrders)} accentClass="before:bg-teal-500" />
            <StatCard label="Attributed to visits" value={formatNumber(a.commerce.attributedOrders)} accentClass="before:bg-cyan-500" />
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">
            Revenue &amp; paid orders come from your actual WooCommerce orders (last {days} days) — not the on-site
            checkout event, so they can&apos;t be inflated. <strong>Attributed to visits</strong> = paid orders whose
            email matches an identified on-site visitor.
          </p>
          <p className="-mt-3 text-xs text-muted-foreground">
            Totals over the last {days} days. <strong>Identified</strong> = visitors matched to a CRM contact (by email) — those land on the contact&apos;s
            Website-activity panel. A low % means few visitors have shared an email yet.
          </p>

          {/* Events over time */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Activity over time</CardTitle>
              <CardDescription>
                Total tracked events per day. Watch the trend, not the absolute number — a sustained rise means more engagement; a sudden drop to
                zero usually means the snippet stopped firing (deploy or tag-manager change).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AreaChart data={a.byDay} color="var(--chart-6)" />
            </CardContent>
          </Card>

          {/* Funnel */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Browse → buy funnel</CardTitle>
              <CardDescription>
                Distinct visitors reaching each stage: viewed a page → viewed a product → added to cart → checked out. The biggest step-down is your
                weakest point — e.g. lots of product views but few add-to-carts points at pricing or PDP friction.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FunnelChart data={a.funnel} />
            </CardContent>
          </Card>

          {/* Breakdowns */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Top pages</CardTitle>
                <CardDescription>
                  Most-viewed page paths. Use it to see which products and content pull traffic, and to spot high-interest pages worth a popup or a
                  follow-up campaign.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <BarList data={a.topPages} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Top products viewed</CardTitle>
                <CardDescription>
                  Products getting the most views — demand signals even before a sale. Pair with stock and the cross-sell panel to prioritise outreach.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {a.topProducts.length ? (
                  <BarList data={a.topProducts} />
                ) : (
                  <p className="text-sm text-muted-foreground">No product views yet (needs product-page traffic or JSON-LD product schema).</p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Event types</CardTitle>
              <CardDescription>
                The mix of what&apos;s being captured (page views, clicks, scroll depth, form submits, checkout…). Mostly use it to confirm tracking is
                healthy — if you only ever see <code className="rounded bg-muted px-1">pageview</code>, clicks/forms aren&apos;t being captured.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <BarList data={a.topEvents} />
            </CardContent>
          </Card>
        </>
      )}

      {/* Google Analytics 4 enrichment — renders only when the connector is set up. */}
      {ga4 ? (
        <>
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Google Analytics 4</h2>
            <span className="text-xs text-muted-foreground">Property {ga4.propertyId} · last {days} days</span>
          </div>

          <div className="dc-stagger grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard label="Sessions" value={formatNumber(ga4.totals.sessions)} />
            <StatCard label="Active users" value={formatNumber(ga4.totals.users)} />
            <StatCard label="New users" value={formatNumber(ga4.totals.newUsers)} />
            <StatCard label="Engagement rate" value={`${ga4.totals.engagementRate}%`} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Sessions &amp; users</CardTitle>
              <CardDescription>
                GA4 traffic alongside the CRM&apos;s own tracking above — GA4 sees ALL visitors (before consent-gated CRM
                tracking kicks in), so expect these numbers to run higher.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LineChart
                data={ga4.byDay}
                series={[
                  { key: "sessions", name: "Sessions" },
                  { key: "users", name: "Active users" },
                ]}
              />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Acquisition channels</CardTitle>
                <CardDescription>Where sessions come from — organic, direct, paid, referral, email…</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList data={ga4.channels} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Top sources</CardTitle>
                <CardDescription>Source / medium pairs driving the most sessions.</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList data={ga4.sources} color="violet" />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Top landing pages</CardTitle>
              <CardDescription>Where visitors arrive — pair with the CRM funnel above to see which entries convert.</CardDescription>
            </CardHeader>
            <CardContent>
              <BarList data={ga4.landingPages} color="cyan" />
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
