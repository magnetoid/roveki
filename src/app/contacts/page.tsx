import { listCustomers, storeCurrency, type CustomerFilter } from "@/lib/analytics/queries";
import { allTags } from "@/lib/crm/tags";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { getSegment, listSegments } from "@/lib/segments/service";
import { listUsers } from "@/lib/auth/users";
import { isOmnisendWriteEnabled } from "@/lib/settings/credentials";
import { derivedDataAgeMs } from "@/lib/analytics/recompute-queue";
import { contactsViewCounts } from "@/lib/analytics/contacts-views";
import { contactsAnswer } from "@/lib/analytics/contacts-copy";
import { CreateSegmentFromTag } from "@/components/customers/create-segment-from-tag";
import { AddCustomerDialog } from "@/components/customers/add-customer-dialog";
import { PageHeader } from "@/components/page-header";
import { CustomerFilters } from "@/components/customers/customer-filters";
import { PrintButton } from "@/components/print-button";
import { ContactsTable, ContactsColumnsProvider, ColumnsButton } from "@/components/customers/contacts-table";
import { ContactsSelectionProvider } from "@/components/customers/contacts-selection";
import { BulkActionBar } from "@/components/customers/bulk-action-bar";
import { SaveViewButton } from "@/components/customers/save-view-button";
import { Answer, DataHealth, type HealthRow } from "@/components/briefing/primitives";
import { ChipRow, type ChipGroup } from "@/components/briefing/chips";
import { TablePagination } from "@/components/ui/table-pagination";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getUserPreferences } from "@/lib/crm/preferences";
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

/** Params that describe WHICH contacts, as opposed to how they are presented.
 *  Only these make the view "filtered" — a re-sort is still the whole book. */
const FILTER_KEYS = ["search", "lifecycle", "band", "rfm", "reorder", "joined", "owner", "tag", "segmentId", "from", "to", "contacted"] as const;

/** Human names for the active filters, for the answer sentence. */
const FILTER_LABEL: Record<string, string> = {
  search: "a search",
  lifecycle: "lifecycle",
  band: "frequency band",
  rfm: "RFM segment",
  reorder: "reorder timing",
  joined: "join date",
  owner: "owner",
  tag: "tag",
  segmentId: "segment",
  from: "last-order date",
  to: "last-order date",
  contacted: "contact history",
};

/** Short money for a prose clause ("£41.2k"), where the exact pound is noise. */
function compactMoney(n: number, currency: string): string | null {
  if (n <= 0) return null;
  if (n < 1000) return formatCurrency(n, currency);
  return `${formatCurrency(Math.round(n / 100) / 10, currency).replace(/\.0$/, "")}k`;
}

/** An age in milliseconds, spoken. Takes the AGE rather than a timestamp on
 *  purpose: `derivedDataAgeMs` has already read the clock, so re-reading it here
 *  would make the render impure for no gain. */
function spokenAge(ms: number): string {
  if (!Number.isFinite(ms)) return "never built";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** The rebuild's own staleness window: the nightly recompute runs every 24h, so
 *  half a day old is worth flagging and a day old is past its window. */
function metricsState(ageMs: number): HealthRow["state"] {
  if (!Number.isFinite(ageMs)) return "stale";
  if (ageMs > 24 * 3_600_000) return "stale";
  if (ageMs > 12 * 3_600_000) return "warn";
  return "ok";
}

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const page = Math.max(1, Number(get("page") ?? "1") || 1);
  const segmentId = get("segmentId") ? Number(get("segmentId")) : undefined;

  const filter: CustomerFilter = {
    search: get("search"),
    lifecycle: get("lifecycle"),
    band: get("band"),
    rfm: get("rfm"),
    reorder: get("reorder"),
    joined: get("joined"),
    owner: get("owner"),
    tag: get("tag"),
    segmentId,
    from: get("from"),
    to: get("to"),
    contacted: get("contacted"),
    sort: get("sort"),
    dir: get("dir") === "asc" ? "asc" : "desc",
  };

  // Gate BEFORE fetching any PII: a deactivated user keeps a valid cookie for 30
  // days (proxy admits it), and a not-enrolled user under a "required" 2FA policy
  // must not reach this data. requirePageUser redirects to /login or /mfa-setup.
  const me = await requirePageUser();
  // Same rule as the contact 360, the company 360, ⌘K and /api/deals: the plugin
  // flag says the FEATURE exists, not that this caller may see it. `withDeals`
  // attaches each contact's open deal — stage and title — to every row of this
  // list, so gating on the flag alone handed a `support` seat the pipeline for
  // the whole contact book, on a higher-traffic page than the 360 that was
  // fixed in v0.5.230. Missed then because the deal-visibility scan matches
  // helper NAMES and this page reaches deals through listCustomers.
  const dealsOn = (await isPluginEnabled("deals")) && atLeastRole(me.role, "sales");
  const canAssign = atLeastRole(me.role, "sales");
  const storeOn = await isStoreOn();

  const [{ rows, total }, currency, seg, tags, prefs, counts, metricsAge, segs, users, omnisendWrite] =
    await Promise.all([
      listCustomers(filter, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, { withDeals: dealsOn }),
      storeCurrency(),
      segmentId ? getSegment(segmentId) : Promise.resolve(null),
      allTags(),
      getUserPreferences(me.id),
      contactsViewCounts(),
      derivedDataAgeMs(),
      canAssign ? listSegments() : Promise.resolve([]),
      canAssign ? listUsers() : Promise.resolve([]),
      isOmnisendWriteEnabled(),
    ]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const next = new URLSearchParams();
    Object.entries(sp).forEach(([k, v]) => typeof v === "string" && next.set(k, v));
    next.set("page", String(p));
    return `/contacts?${next.toString()}`;
  };

  /* ---- the answer ------------------------------------------------------ */

  // A segment view names the segment rather than the generic word, because
  // "Filtered by segment" is a worse sentence than the segment's own name.
  const activeFilters = FILTER_KEYS.filter((k) => get(k) != null && get(k) !== "").map((k) =>
    k === "segmentId" && seg ? `“${seg.name}”` : FILTER_LABEL[k],
  );
  // from+to are one filter to a reader even though they are two params.
  const uniqueFilters = [...new Set(activeFilters)];

  const answer = contactsAnswer({
    total: counts.total,
    shown: total,
    activeFilters: uniqueFilters,
    reorderDue: counts.reorderDue,
    reorderOverdue: counts.reorderOverdue,
    atRiskVip: counts.atRiskVip,
    reorderStake: compactMoney(counts.reorderStake, currency),
    atRiskStake: compactMoney(counts.atRiskStake, currency),
    storeOn,
  });

  const health: HealthRow[] = [
    {
      label: "Contact metrics",
      age: spokenAge(metricsAge),
      state: metricsState(metricsAge),
    },
  ];
  const staleNote =
    health[0].state === "stale"
      ? "Contact metrics were last rebuilt over a day ago, so reorder timing and lifecycle below may be out of date."
      : undefined;

  /* ---- saved views ------------------------------------------------------ */

  // A chip sets only its own params: it always drops ?page (a filter change
  // invalidates the offset) and always keeps ?sort/?dir (how you read the list
  // is not part of which list you are reading).
  const viewHref = (params: Record<string, string> | null) => {
    const next = new URLSearchParams();
    const sort = get("sort");
    const dir = get("dir");
    if (sort) next.set("sort", sort);
    if (dir) next.set("dir", dir);
    Object.entries(params ?? {}).forEach(([k, v]) => next.set(k, v));
    const qs = next.toString();
    return qs ? `/contacts?${qs}` : "/contacts";
  };
  const unfiltered = uniqueFilters.length === 0;

  // `contactViews` is optional in the preferences blob — a user who has never
  // saved one has no key at all, not an empty array.
  const savedViews = prefs.contactViews ?? [];


  const allGroups: ChipGroup[] = [
    {
      chips: [{ key: "all", label: "All", href: viewHref(null), count: counts.total, active: unfiltered }],
    },
    {
      label: "Needs attention",
      // Reorder timing and the at-risk VIP queue are store concepts (the band
      // filter behind the second one is hidden too while the store is off).
      chips: storeOn ? [
        {
          key: "reorder",
          label: "Due to reorder",
          href: viewHref({ reorder: "due" }),
          count: counts.reorderDue,
          tone: "warn",
          active: get("reorder") === "due",
        },
        {
          key: "atrisk",
          label: "At-risk VIPs",
          href: viewHref({ lifecycle: "At-Risk", band: "frequent_vip" }),
          count: counts.atRiskVip,
          tone: "risk",
          active: get("lifecycle") === "At-Risk" && get("band") === "frequent_vip",
        },
      ] : [],
    },
    {
      chips: [
        {
          key: "new",
          label: "New this month",
          href: viewHref({ joined: "month" }),
          count: counts.newThisMonth,
          active: get("joined") === "month",
        },
        {
          key: "unassigned",
          label: "Unassigned",
          href: viewHref({ owner: "none" }),
          count: counts.unassigned,
          active: get("owner") === "none",
        },
      ],
    },
    // The user's own saved views carry no count: recomputing an arbitrary saved
    // query on every render is the one place the count is not worth its scan.
    {
      chips: savedViews.map((v) => ({
        key: v.id,
        label: v.name,
        href: `/contacts?${v.query}`,
        count: null,
      })),
    },
  ];
  const groups = allGroups.filter((g) => g.chips.length > 0);

  const sortLabel = get("sort") ?? "totalSpent";
  // Store sort keys read as nothing while the store is off — and the default
  // (spend) is one of them, so an unsorted list states no ordering.
  const sortText = storeOn || !STORE_SORT_LABEL_KEYS.has(sortLabel) ? (SORT_LABEL[sortLabel] ?? sortLabel) : null;
  const sortDir = get("dir") === "asc" ? "low to high" : "high to low";

  return (
    <ContactsColumnsProvider initialColumns={prefs.contactColumns}>
      <ContactsSelectionProvider>
        <div className="space-y-5">
          {/* No title/description: /contacts has an exact PAGE_HELP entry, so the
              app shell's PageIntro already renders the h1 and the summary, and a
              second one would be a duplicate heading. */}
          <PageHeader>
            {filter.tag ? <CreateSegmentFromTag tag={filter.tag} /> : null}
            <ColumnsButton />
            <PrintButton title="Contacts" />
            <AddCustomerDialog />
          </PageHeader>

          {/* The page opens with what is in the book and what in it needs you. */}
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            <Answer
              eyebrow={answer.eyebrow}
              lead={
                <>
                  <span className="font-semibold">{answer.leadStrong}</span> {answer.leadRest}
                </>
              }
              support={answer.support}
            />
            <div className="hidden w-px self-stretch bg-border sm:block" aria-hidden />
            <DataHealth rows={health} note={staleNote} />
          </div>

          {!answer.empty ? (
            <>
              <ChipRow
                groups={groups}
                trailing={<SaveViewButton views={savedViews} />}
              />

              <div className="flex flex-wrap items-end justify-between gap-3">
                <CustomerFilters tags={tags} />
                {sortText ? (
                  <span className="text-sm text-muted-foreground">
                    Sorted by{" "}
                    <span className="font-medium text-foreground">
                      {sortText}, {sortDir}
                    </span>
                  </span>
                ) : null}
              </div>

              <BulkActionBar
                segments={segs.filter((s) => s.mode === "manual").map((s) => ({ id: s.id, name: s.name }))}
                users={users.map((u) => ({ id: u.id, name: u.name, email: u.email }))}
                canAssign={canAssign}
                omnisendWriteEnabled={omnisendWrite}
              />
            </>
          ) : null}

          <ContactsTable rows={rows} currency={currency} />

          <TablePagination
            summary={
              <>
                {formatNumber(total)} contacts · page {page} of {pages}
              </>
            }
            prevHref={pageHref(page - 1)}
            nextHref={pageHref(page + 1)}
            prevDisabled={page <= 1}
            nextDisabled={page >= pages}
          />
        </div>
      </ContactsSelectionProvider>
    </ContactsColumnsProvider>
  );
}

/** Sort keys spelled the way the sentence reads them, so the default ordering
 *  is stated rather than left for the reader to infer from the column shading. */
const SORT_LABEL: Record<string, string> = {
  totalSpent: "spend",
  orders: "orders",
  lastOrderAt: "last order",
  firstOrderAt: "first order",
  aov: "average order value",
  email: "email",
};

/** The SORT_LABEL entries that rank by store data. */
const STORE_SORT_LABEL_KEYS: ReadonlySet<string> = new Set(["totalSpent", "orders", "lastOrderAt", "firstOrderAt", "aov"]);
