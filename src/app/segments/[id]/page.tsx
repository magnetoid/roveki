import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, DownloadIcon, UsersIcon } from "lucide-react";
import { getSegment } from "@/lib/segments/service";
import { describeCriteria } from "@/lib/segments/describe";
import { listCustomers, storeCurrency, type CustomerFilter } from "@/lib/analytics/queries";
import { allTags } from "@/lib/crm/tags";
import { getUserPreferences } from "@/lib/crm/preferences";
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";
import { isOmnisendConfigured } from "@/lib/settings";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { DeleteSegmentButton } from "@/components/segments/delete-segment-button";
import { PrintButton } from "@/components/print-button";
import { PushControls } from "@/components/segments/push-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TablePagination } from "@/components/ui/table-pagination";
import { CATEGORY_LABELS } from "@/lib/ui/labels";
import { segmentColor } from "@/lib/ui/segment-colors";
import { cn } from "@/lib/utils";
import { SegmentColorPicker } from "@/components/segments/color-picker";
import { segmentPlay } from "@/lib/playbook";
import { AiStrategyCard } from "@/components/segments/ai-strategy-card";
import { AddContactsButton } from "@/components/segments/manual-members";
import { CustomerFilters } from "@/components/customers/customer-filters";
import { ContactsTable, ContactsColumnsProvider, ColumnsButton } from "@/components/customers/contacts-table";
import { formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function SegmentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Gate before any fetch: bulk member PII is sales+ (mirrors the list page and
  // the API); requirePageUser also blocks deactivated/stale sessions + unenrolled
  // users under a "required" 2FA policy.
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Segments" min="sales" />;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const seg = await getSegment(id);
  if (!seg) notFound();

  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const page = Math.max(1, Number(get("page") ?? "1") || 1);

  // The member list is the full contacts stack pinned to this segment (feedback
  // #20) — same filters (incl. last-contacted), sortable columns, column picker
  // and per-row log-call as /contacts, via listCustomers({ segmentId }).
  const filter: CustomerFilter = {
    search: get("search"),
    lifecycle: get("lifecycle"),
    band: get("band"),
    rfm: get("rfm"),
    reorder: get("reorder"),
    tag: get("tag"),
    segmentId: id,
    from: get("from"),
    to: get("to"),
    contacted: get("contacted"),
    sort: get("sort"),
    dir: get("dir") === "asc" ? "asc" : "desc",
  };
  const dealsOn = await isPluginEnabled("deals");
  const storeOn = await isStoreOn();
  const [{ rows, total }, currency, tags, prefs] = await Promise.all([
    listCustomers(filter, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, { withDeals: dealsOn }),
    storeCurrency(),
    allTags(),
    getUserPreferences(me.id),
  ]);
  const canExport = atLeastRole(me.role, "manager");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const next = new URLSearchParams();
    Object.entries(sp).forEach(([k, v]) => typeof v === "string" && next.set(k, v));
    next.set("page", String(p));
    return `/segments/${id}?${next.toString()}`;
  };

  // Canned play — the strategy card's instant fallback while the AI version loads.
  const play = segmentPlay(seg.category, seg.slug);

  return (
    <ContactsColumnsProvider initialColumns={prefs.contactColumns}>
      <SetBreadcrumb label={seg.name} />
      <Button variant="ghost" size="sm" className="mb-3" render={<Link href="/segments" />}>
        <ArrowLeftIcon /> All segments
      </Button>

      <PageHeader title={seg.name} description={seg.description ?? undefined}>
        {seg.mode === "manual" ? <AddContactsButton segmentId={id} /> : null}
        {canExport ? (
          <Button variant="outline" size="sm" render={<a href={`/api/segments/${id}/export`} />}>
            <DownloadIcon /> Export CSV
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" render={<Link href={`/contacts?segmentId=${id}`} />}>
          <UsersIcon /> Open in Customers
        </Button>
        <ColumnsButton />
        {!seg.isPrebuilt ? <DeleteSegmentButton id={id} name={seg.name} /> : null}
        <PrintButton title={`Segment — ${seg.name}`} />
      </PageHeader>

      <div className="mb-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", segmentColor(seg.color, seg.category).chip)}>
            <span className={cn("size-2 rounded-full", segmentColor(seg.color, seg.category).dot)} />
            {CATEGORY_LABELS[seg.category ?? "custom"] ?? seg.category}
          </span>
          {seg.mode === "manual" ? (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300">
              List · hand-picked
            </Badge>
          ) : (
            <Badge variant="outline">Smart segment · auto-updates</Badge>
          )}
          <Badge variant="secondary" className="tabular-nums">
            {formatNumber(seg.memberCount)} members
          </Badge>
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{seg.omnisendTag}</code>
          {seg.pushEvent ? <Badge variant="outline">event: {seg.pushEvent}</Badge> : null}
          <SegmentColorPicker segmentId={id} color={seg.color} category={seg.category} />
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {seg.mode === "manual" ? (
            <>
              <span className="font-medium text-foreground">Manual segment:</span> a hand-picked list — its members are
              exactly the contacts you add with <span className="font-medium text-foreground">Add contacts</span>, and
              are never changed by rules. They&rsquo;re tagged{" "}
              <code className="rounded bg-muted px-1">{seg.omnisendTag ?? `seg:${seg.slug}`}</code> in Omnisend so your
              automations can target them.
            </>
          ) : (
            <>
              <span className="font-medium text-foreground">Defined as:</span> {describeCriteria(seg.criteria)}.{" "}
              Membership is re-evaluated automatically on every sync — the customers who match right now are tagged{" "}
              <code className="rounded bg-muted px-1">{seg.omnisendTag ?? `seg:${seg.slug}`}</code> in Omnisend so your
              automations can target them.
            </>
          )}
        </p>
        {/* The strategy is grounded in store data (orders, spend, products), so it goes with the store. */}
        {storeOn ? <AiStrategyCard
          segmentId={id}
          tag={seg.omnisendTag ?? `seg:${seg.slug}`}
          // Canned play as the instant fallback — shown until the AI strategy
          // (grounded in this segment's rule + member profile) arrives, and
          // kept if AI is off or generation fails.
          fallback={{
            name: play.name,
            whatItIs: play.whatItIs,
            whyItMatters: play.whyItMatters,
            howToTarget: play.howToTarget,
            channel: play.channel,
            timing: play.timing,
            offer: play.offer,
            actions: [],
            ai: false,
            model: null,
            generatedAt: null,
          }}
        /> : null}
      </div>

      <CustomerFilters tags={tags} />

      <ContactsTable
        rows={rows}
        currency={currency}
        removeFromSegmentId={seg.mode === "manual" ? id : undefined}
        emptyMessage={
          seg.mode === "manual"
            ? "No contacts yet — use “Add contacts” to build this list."
            : "No members match the current filters."
        }
      />

      <TablePagination
        summary={<>{formatNumber(total)} members · page {page} of {pages}</>}
        prevHref={pageHref(page - 1)}
        nextHref={pageHref(page + 1)}
        prevDisabled={page <= 1}
        nextDisabled={page >= pages}
      />

      <div className="mt-6">
        <PushControls
          segmentId={id}
          omnisendTag={seg.omnisendTag ?? `seg:${seg.slug}`}
          pushEnabled={seg.pushEnabled}
          pushProperties={seg.pushProperties}
          pushEvent={seg.pushEvent}
          omnisendConfigured={await isOmnisendConfigured()}
        />
      </div>
    </ContactsColumnsProvider>
  );
}
