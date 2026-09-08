import { listCustomers, storeCurrency, type CustomerFilter } from "@/lib/analytics/queries";
import { allTags } from "@/lib/crm/tags";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { getSegment } from "@/lib/segments/service";
import { CreateSegmentFromTag } from "@/components/customers/create-segment-from-tag";
import { AddCustomerDialog } from "@/components/customers/add-customer-dialog";
import { PageHeader } from "@/components/page-header";
import { CustomerFilters } from "@/components/customers/customer-filters";
import { PrintButton } from "@/components/print-button";
import { ContactsTable, ContactsColumnsProvider, ColumnsButton } from "@/components/customers/contacts-table";
import { TablePagination } from "@/components/ui/table-pagination";
import { formatNumber } from "@/lib/format";
import { getUserPreferences } from "@/lib/crm/preferences";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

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
  const [{ rows, total }, currency, seg, tags, prefs] = await Promise.all([
    listCustomers(filter, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, { withDeals: dealsOn }),
    storeCurrency(),
    segmentId ? getSegment(segmentId) : Promise.resolve(null),
    allTags(),
    getUserPreferences(me.id),
  ]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const next = new URLSearchParams();
    Object.entries(sp).forEach(([k, v]) => typeof v === "string" && next.set(k, v));
    next.set("page", String(p));
    return `/contacts?${next.toString()}`;
  };

  return (
    <ContactsColumnsProvider initialColumns={prefs.contactColumns}>
      <PageHeader
        title="Contacts"
        description={
          seg
            ? `Members of “${seg.name}”. Spend is ex-VAT.`
            : "Your contact book — health, lifecycle, reorder timing and value. Click a contact to open their 360. Spend is ex-VAT."
        }
      >
        {filter.tag ? <CreateSegmentFromTag tag={filter.tag} /> : null}
        <AddCustomerDialog />
        <ColumnsButton />
        <PrintButton title="Contacts" />
      </PageHeader>
      <CustomerFilters tags={tags} />

      <ContactsTable rows={rows} currency={currency} />

      <TablePagination
        summary={
          <>
            {formatNumber(total)} customers · page {page} of {pages}
          </>
        }
        prevHref={pageHref(page - 1)}
        nextHref={pageHref(page + 1)}
        prevDisabled={page <= 1}
        nextDisabled={page >= pages}
      />
    </ContactsColumnsProvider>
  );
}
