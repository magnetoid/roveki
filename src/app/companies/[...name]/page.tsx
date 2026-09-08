import Link from "next/link";
import { notFound } from "next/navigation";
import {
  RiBuilding2Line,
  RiMapPinLine,
  RiStickyNoteLine,
  RiTargetLine,
} from "@/lib/icons/remix-shim";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { QuickNoteButton } from "@/components/notes/quick-note-button";
import { ActionHistory } from "@/components/customers/action-history";
import { StatCard } from "@/components/tremor/stat";
import { ChartCard } from "@/components/tremor/chart-card";
import { BarChart } from "@/components/tremor/bar-chart";
import { BarList } from "@/components/tremor/bar-list";
import { CategoryBar } from "@/components/tremor/category-bar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCompany, getCompanyInsights } from "@/lib/crm/companies";
import { listDealsForCompany } from "@/lib/crm/deals";
import { listAllNotes } from "@/lib/crm/notes";
import { actorsOf } from "@/lib/crm/action-history";
import { dealStageLabel, isDealTerminal } from "@/lib/crm/constants";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { storeCurrency } from "@/lib/analytics/queries";
import { htmlToText } from "@/lib/html";
import { formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });

const churnDot = (risk: number) => (risk < 34 ? "bg-emerald-500" : risk < 67 ? "bg-amber-500" : "bg-red-500");

export default async function CompanyDetailPage({ params }: { params: Promise<{ name: string[] }> }) {
  // Catch-all segment: company names can contain "/" ("C/o Simon Henry", "N/A").
  // `[...name]` captures every segment; decode each, then rejoin. Next's dynamic
  // params are NOT auto-decoded here (see contacts/[key], which decodeURIComponent's
  // its key), so a name arriving as "Beauty%20…" must be decoded to match the stored
  // company. Guard the decode: an already-decoded value with a literal '%' throws.
  const name = (await params).name
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join("/");
  const [company, currency, me, dealsPluginOn] = await Promise.all([
    getCompany(name),
    storeCurrency(),
    requirePageUser(),
    isPluginEnabled("deals"),
  ]);
  if (!company) notFound();

  // The plugin flag says the feature EXISTS, not that this caller may see it.
  // `support` is refused by /deals, /pipeline and /api/deals, and ⌘K withholds
  // deal titles and values from them — so a company 360 gated on the flag alone
  // handed that role the pipeline for every company in the book. Same expression
  // as ⌘K and the contact 360. (Found by looking for the other instances of the
  // defect the sweep reported on the CONTACT 360; this one it did not report.)
  const dealsOn = dealsPluginOn && atLeastRole(me.role, "sales");

  // Use the canonical stored name from getCompany for every downstream lookup, so
  // a differently-cased URL still resolves notes/deals/insights consistently.
  const canonical = company.name;
  const [insights, deals, notes] = await Promise.all([
    getCompanyInsights(canonical),
    dealsOn ? listDealsForCompany(canonical) : Promise.resolve([]),
    me
      ? listAllNotes({ userId: me.id, isAdmin: me.role === "admin", role: me.role }, { entityType: "company", entityId: canonical })
      : Promise.resolve([]),
  ]);

  const location = [company.city, company.country].filter(Boolean).join(", ");
  // AOV = paid net spend ÷ PAID order count. Dividing by the all-status order
  // count (which includes cancelled/failed/deleted_remote) understated it (#21).
  const aov = company.paidOrders > 0 ? Number(company.totalSpent) / company.paidOrders : null;
  const openDeals = deals.filter((d) => !isDealTerminal(d.stage));
  const openDealValue = openDeals.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
  const revenueData = insights.revenueByMonth.map((r) => ({ month: monthLabel(r.month), revenue: r.revenue }));
  // Drill-downs: order-backed cards open this company's orders (filterable, each
  // order clickable through to its detail); people-backed cards jump to members.
  const ordersHref = `/orders?company=${encodeURIComponent(company.name)}`;

  return (
    <div className="space-y-6">
      <SetBreadcrumb label={company.name} />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 font-heading text-2xl font-semibold tracking-tight">
            <span className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <RiBuilding2Line className="size-5" />
            </span>
            {company.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-3 text-sm">
            <Link href="/companies" className="text-muted-foreground hover:underline">← All companies</Link>
            {location ? (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <RiMapPinLine className="size-3.5" /> {location}
              </span>
            ) : null}
          </p>
        </div>
        <QuickNoteButton entity={{ type: "company", id: company.name, label: company.name }} />
      </div>

      {/* KPI strip */}
      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Contacts" value={company.contacts} accentClass="before:bg-sky-500" href="#members" />
        <StatCard
          label="Orders"
          value={formatNumber(company.orders)}
          sub={insights.openTasks > 0 ? `${insights.openTasks} open task${insights.openTasks === 1 ? "" : "s"}` : undefined}
          accentClass="before:bg-violet-500"
          href={ordersHref}
        />
        <StatCard
          label="Total spend"
          value={formatCurrency(company.totalSpent, currency)}
          sub={aov != null ? `AOV ${formatCurrency(aov, currency)}` : undefined}
          accentClass="before:bg-emerald-500"
          href={ordersHref}
        />
        <StatCard
          label="Last order"
          value={company.lastOrderAt ? formatRelative(company.lastOrderAt) : "—"}
          accentClass="before:bg-amber-500"
          href={ordersHref}
        />
        <StatCard
          label="Predicted value 12m"
          value={formatCurrency(insights.predictedClv, currency)}
          sub="sum across contacts"
          accentClass="before:bg-teal-500"
          href="#members"
        />
        <StatCard
          label="Churn risk"
          value={insights.avgChurnRisk != null ? `${insights.avgChurnRisk}%` : "—"}
          sub={
            insights.openComplaints > 0
              ? `${insights.openComplaints} open complaint${insights.openComplaints === 1 ? "" : "s"}`
              : undefined
          }
          dotClass={insights.avgChurnRisk != null ? churnDot(insights.avgChurnRisk) : undefined}
        />
      </div>

      {/* Revenue trend */}
      <ChartCard
        title="Revenue by month"
        subtitle="Completed + processing order totals (inc VAT) across every contact at this company, last 12 months."
      >
        <BarChart data={revenueData} index="month" series={[{ key: "revenue", name: "Revenue" }]} currency={currency} height={220} />
      </ChartCard>

      {/* Products + brand mix */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top products</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              data={insights.topProducts}
              color="violet"
              valueFormatter={(n) => formatCurrency(n, currency, 0)}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Brand mix</CardTitle>
          </CardHeader>
          <CardContent>
            {insights.brandMix.length ? (
              <CategoryBar
                values={insights.brandMix.map((b) => b.value)}
                labels={insights.brandMix.map((b) => b.label)}
                valueFormatter={(n) => formatCurrency(n, currency, 0)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">No purchases yet.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Deals */}
      {dealsOn && deals.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <RiTargetLine className="size-4 text-muted-foreground" /> Deals
              <span className="text-xs font-normal text-muted-foreground">
                {openDeals.length} open · {formatCurrency(openDealValue, currency, 0)} in play
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Deal</th>
                  <th className="px-4 py-2 font-medium">Stage</th>
                  <th className="hidden px-4 py-2 font-medium sm:table-cell">Contact</th>
                  <th className="hidden px-4 py-2 font-medium md:table-cell">Owner</th>
                  <th className="px-4 py-2 text-right font-medium">Value</th>
                  <th className="hidden px-4 py-2 text-right font-medium lg:table-cell">Expected close</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {deals.map((d) => (
                  <tr key={d.id} className="transition-colors hover:bg-muted/40">
                    <td className="max-w-[240px] px-4 py-2.5">
                      <Link href={`/deals/${d.id}`} className="truncate font-medium hover:underline">
                        {d.title}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant={d.stage === "converted" ? "default" : "outline"}
                        className={d.stage === "lost" ? "text-muted-foreground line-through" : ""}
                      >
                        {dealStageLabel(d.stage)}
                      </Badge>
                    </td>
                    <td className="hidden max-w-[180px] truncate px-4 py-2.5 text-muted-foreground sm:table-cell">
                      {d.customerName ?? "—"}
                    </td>
                    <td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">{d.ownerName ?? "—"}</td>
                    <td className="px-4 py-2.5 text-right font-medium tabular-nums">
                      {d.value ? formatCurrency(d.value, currency, 0) : "—"}
                    </td>
                    <td className="hidden px-4 py-2.5 text-right text-xs text-muted-foreground lg:table-cell">
                      {d.expectedCloseAt ? formatDate(d.expectedCloseAt) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {/* Company notes */}
      {notes.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <RiStickyNoteLine className="size-4 text-muted-foreground" /> Company notes
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {notes.map((n) => (
              <div key={n.id} className="rounded-lg border bg-muted/20 p-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  {n.pinned ? <Badge variant="outline" className="text-[10px]">Pinned</Badge> : null}
                  <span>{n.authorName ?? "Unknown"}</span>
                  {n.createdAt ? <span>· {formatRelative(n.createdAt)}</span> : null}
                </div>
                <p className="whitespace-pre-wrap text-sm">{htmlToText(n.body)}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Activity timeline */}
      {insights.activity.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionHistory events={insights.activity} actors={actorsOf(insights.activity)} />
          </CardContent>
        </Card>
      ) : null}

      {/* Members */}
      <div id="members" className="scroll-mt-20 overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Contact</th>
              <th className="hidden px-4 py-2 font-medium sm:table-cell">Type</th>
              <th className="hidden px-4 py-2 font-medium md:table-cell">Phone</th>
              <th className="px-4 py-2 text-right font-medium">Orders</th>
              <th className="px-4 py-2 text-right font-medium">Spend</th>
              <th className="hidden px-4 py-2 text-right font-medium lg:table-cell">Last order</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {company.members.map((m) => (
              <tr key={m.customerKey} className="transition-colors hover:bg-muted/40">
                <td className="max-w-[240px] px-4 py-2.5">
                  <Link href={`/contacts/${encodeURIComponent(m.customerKey)}`} className="hover:underline">
                    <div className="truncate font-medium">{m.name}</div>
                    {m.email ? <div className="truncate text-xs text-muted-foreground">{m.email}</div> : null}
                  </Link>
                </td>
                <td className="hidden px-4 py-2.5 sm:table-cell">
                  {m.customerType ? (
                    <Badge variant="outline" className="text-[10px] capitalize">{m.customerType}</Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">{m.phone || "—"}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{m.orders ?? 0}</td>
                <td className="px-4 py-2.5 text-right font-medium tabular-nums">{formatCurrency(m.totalSpent, currency)}</td>
                <td className="hidden px-4 py-2.5 text-right text-xs text-muted-foreground lg:table-cell">
                  {m.lastOrderAt ? formatRelative(m.lastOrderAt) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
