/**
 * Company 360 — the account view.
 *
 * The screen answers one question: what is this account worth, and which of its
 * people are behind that. So it opens with the six whole-company figures in ONE
 * bordered band (not six loose cards — they describe one account, so they read
 * as one object), then the two shapes that explain the band (revenue over time,
 * brand mix), then the members with their individual states.
 *
 * Every cell of the band carries its basis, because the band deliberately mixes
 * bases: Orders counts every status, Total spend is paid-only ex-VAT net of
 * refunds, the revenue bars are gross inc-VAT, and Predicted 12m is a recompute
 * heuristic. The wording for all of it is computed in `@/lib/crm/company-copy`
 * (ADR 0016) and unit-tested there, not typed inline here.
 *
 * Read-only: every source on this page is a SELECT against our own Postgres.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { QuickNoteButton } from "@/components/notes/quick-note-button";
import { ActionHistory } from "@/components/customers/action-history";
import { BarList } from "@/components/tremor/bar-list";
import { CategoryBar } from "@/components/tremor/category-bar";
import { Panel, StatStrip, type Stat } from "@/components/briefing/primitives";
import { Chip } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { getCompany, getCompanyInsights } from "@/lib/crm/companies";
import { listDealsForCompany } from "@/lib/crm/deals";
import { listAllNotes } from "@/lib/crm/notes";
import { actorsOf } from "@/lib/crm/action-history";
import { isDealTerminal } from "@/lib/crm/constants";
import { companyCopy } from "@/lib/crm/company-copy";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";
import { storeCurrency } from "@/lib/analytics/queries";
import { htmlToText } from "@/lib/html";
import { appLocale, formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";
import { MembersTable } from "./components/members-table";
import { DealsList } from "./components/deals-list";
import { RevenueStrip, type RevenueBar } from "./components/revenue-strip";
import { PluginDisabled } from "@/components/plugin-disabled";

export const dynamic = "force-dynamic";

/** "2026-09" → "Sep 26". Pinned to UTC because the key is a UTC instant: in a
 *  behind-UTC render zone an unpinned formatter rolls midnight back a day and
 *  labels every bucket with the PREVIOUS month — and the strip now carries only
 *  two labels, so there is nothing else to catch the slip. */
const MONTH_FMT = () => new Intl.DateTimeFormat(appLocale(), { month: "short", year: "2-digit", timeZone: "UTC" });
const monthLabel = (ym: string) => MONTH_FMT().format(new Date(`${ym}-01T00:00:00Z`));

/** Churn risk in the shared five-tone vocabulary — the same thresholds the page
 *  has always used, spoken in the language every other screen uses. */
const churnTone = (risk: number): Tone => (risk < 34 ? "ok" : risk < 67 ? "warn" : "risk");

export default async function CompanyDetailPage({ params }: { params: Promise<{ name: string[] }> }) {
  if (!(await isPluginEnabled("companies"))) return <PluginDisabled title="Company" name="Companies" />;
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
  const [company, currency, me, dealsPluginOn, storeOn] = await Promise.all([
    getCompany(name),
    storeCurrency(),
    requirePageUser(),
    isPluginEnabled("deals"),
    isStoreOn(),
  ]);
  if (!company) notFound();

  // The plugin flag says the feature EXISTS, not that this caller may see it.
  // `support` is refused by /deals, /pipeline and /api/deals, and ⌘K withholds
  // deal titles and values from them — so a company 360 gated on the flag alone
  // handed that role the pipeline for every company in the book. Same expression
  // as ⌘K and the contact 360. (Found by looking for the other instances of the
  // defect the sweep reported on the CONTACT 360; this one it did not report.)
  // The redesign shows Deals unconditionally; that is a mockup, not a spec —
  // when the gate is shut the right column is simply Brand mix alone, never an
  // empty placeholder that reveals the plugin exists.
  const dealsOn = dealsPluginOn && atLeastRole(me.role, "sales");

  // Use the canonical stored name from getCompany for every downstream lookup, so
  // a differently-cased URL still resolves notes/deals/insights consistently.
  const canonical = company.name;
  const [insights, deals, notes] = await Promise.all([
    getCompanyInsights(canonical, { orders: storeOn }),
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

  // The series arrives zero-filled to 12 continuous London months, so bar i and
  // label i always name the same month even when nothing was ordered in it.
  const revenueBars: RevenueBar[] = insights.revenueByMonth.map((r) => ({
    key: r.month,
    label: monthLabel(r.month),
    value: r.revenue,
    valueLabel: formatCurrency(r.revenue, currency, 0),
  }));

  const copy = companyCopy({
    store: storeOn,
    contacts: company.contacts,
    orders: company.orders,
    paidOrders: company.paidOrders,
    openTasks: insights.openTasks,
    openComplaints: insights.openComplaints,
    aov: aov != null ? formatCurrency(aov, currency) : null,
    lastOrderDate: company.lastOrderAt ? formatDate(company.lastOrderAt) : null,
    hasForecast: Number(insights.predictedClv) > 0,
    churnRisk: insights.avgChurnRisk,
    scoredContacts: insights.scoredContacts,
    openDeals: openDeals.length,
    openDealValue: formatCurrency(openDealValue, currency, 0),
    totalDeals: deals.length,
  });

  // Drill-downs: order-backed cells open this company's orders (filterable, each
  // order clickable through to its detail); people-backed cells jump to members.
  const ordersHref = `/orders?company=${encodeURIComponent(company.name)}`;
  const contactsStat: Stat = { key: "contacts", label: "Contacts", value: formatNumber(company.contacts), sub: copy.contactsSub, href: "#members" };
  const churnStat: Stat = {
    key: "churn",
    label: "Churn risk",
    value: insights.avgChurnRisk != null ? `${insights.avgChurnRisk}%` : "—",
    sub: copy.churnSub,
    dot: insights.avgChurnRisk != null ? churnTone(insights.avgChurnRisk) : undefined,
  };
  // With no online store there are no orders, spend, last order or forecast to
  // show, and churn risk is computed from orders too: only Contacts is left.
  const stats: Stat[] = storeOn ? [
    contactsStat,
    { key: "orders", label: "Orders", value: formatNumber(company.orders), sub: copy.ordersSub, href: ordersHref },
    {
      key: "spend",
      label: "Total spend",
      value: formatCurrency(company.totalSpent, currency),
      sub: copy.spendSub,
      href: ordersHref,
    },
    {
      key: "last-order",
      label: "Last order",
      value: company.lastOrderAt ? formatRelative(company.lastOrderAt) : "—",
      sub: copy.lastOrderSub,
      href: ordersHref,
    },
    {
      key: "predicted",
      label: "Predicted 12m",
      value: formatCurrency(insights.predictedClv, currency),
      sub: copy.predictedSub,
      href: "#members",
    },
    churnStat,
  ] : [contactsStat];

  return (
    <div className="space-y-5">
      <SetBreadcrumb label={company.name} />

      {/* Header: where you came from, what you are looking at, what you can add. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/companies" className="text-sm text-muted-foreground hover:underline">
            ← All companies
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading text-3xl font-semibold leading-none tracking-tight text-heading">
              {company.name}
            </h1>
            {/* city/country are MAX() across members, so a multi-site account
                shows one of its addresses, not a head office. */}
            {location ? (
              <span
                title="Taken from the billing address on this account's orders."
                className="inline-flex items-center rounded-full border px-2.5 py-[2px] text-xs font-medium text-label"
              >
                {location}
              </span>
            ) : null}
          </div>
        </div>
        <QuickNoteButton
          entity={{ type: "company", id: company.name, label: company.name }}
          label="Quick note"
        />
      </div>

      <StatStrip stats={stats} cols={storeOn ? 6 : 3} />

      <div className={storeOn ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {storeOn ? (
        <Panel
          title="Revenue by month"
          caption={copy.revenueCaption}
          action={<span className="text-xs text-muted-foreground">{copy.revenueMeta}</span>}
        >
          <RevenueStrip bars={revenueBars} empty={copy.revenueEmpty} />
        </Panel>
        ) : null}

        <div className="flex flex-col gap-4">
          {storeOn ? (
          <Panel title="Brand mix" caption={copy.brandCaption}>
            {insights.brandMix.length === 0 ? (
              <p className="text-sm leading-[1.5] text-muted-foreground">{copy.brandEmpty}</p>
            ) : (
              <CategoryBar
                values={insights.brandMix.map((b) => b.value)}
                labels={insights.brandMix.map((b) => b.label)}
                valueFormatter={(n) => formatCurrency(n, currency, 0)}
              />
            )}
          </Panel>
          ) : null}

          {dealsOn ? (
            <Panel
              title="Deals"
              caption={copy.dealsCaption}
              action={<span className="text-xs text-muted-foreground">{copy.dealsMeta}</span>}
            >
              <DealsList deals={deals} currency={currency} empty={copy.dealsEmpty} />
            </Panel>
          ) : null}
        </div>
      </div>

      <MembersTable
        members={company.members}
        currency={currency}
        basis={storeOn ? copy.membersBasis : `${formatNumber(company.contacts)} contact${company.contacts === 1 ? "" : "s"}.`}
        store={storeOn}
      />

      {/* Below the redesign's frame, which stops at Members. These are not
          dropped: Top products is the only account-level product view, the notes
          block the only place company-scoped notes surface outside /notes, and
          the activity feed the only account-level timeline anywhere. Each still
          renders only when it has something to say. */}
      {storeOn && insights.topProducts.length > 0 ? (
        <Panel title="Top products" caption={copy.productsCaption}>
          <BarList
            data={insights.topProducts}
            color="violet"
            valueFormatter={(n) => formatCurrency(n, currency, 0)}
          />
        </Panel>
      ) : null}

      {notes.length > 0 ? (
        <Panel title="Company notes" caption={copy.notesCaption}>
          <div className="flex flex-col gap-3">
            {notes.map((n) => (
              <div key={n.id} className="rounded-lg border bg-muted/20 p-3">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {n.pinned ? <Chip why="Kept at the top of this account's notes.">Pinned</Chip> : null}
                  <span>{n.authorName ?? "Unknown"}</span>
                  {n.createdAt ? <span>· {formatRelative(n.createdAt)}</span> : null}
                </div>
                <p className="whitespace-pre-wrap text-sm leading-[1.55] text-foreground">
                  {htmlToText(n.body)}
                </p>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      {insights.activity.length > 0 ? (
        <Panel title="Recent activity" caption={copy.activityCaption}>
          <ActionHistory events={insights.activity} actors={actorsOf(insights.activity)} />
        </Panel>
      ) : null}
    </div>
  );
}
