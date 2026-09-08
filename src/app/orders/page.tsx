import Link from "next/link";
import { RiSearchLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { CreateOrderButton } from "./create-order-button";
import { DateRangePicker } from "@/components/date-range-picker";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { TablePagination, PAGE_SIZES } from "@/components/ui/table-pagination";
import { requirePageUser } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { listOrders, orderStatusCounts } from "@/lib/crm/orders";
import { listDraftViews } from "@/lib/crm/order-drafts";
import { checkWpTransport } from "@/lib/wp/actions/channel";
import { WP_CREATE_ORDER_MIN_PLUGIN_VERSION } from "@/lib/wp/actions/create-order";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";
import { orderStatusBadgeClass } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const DEFAULT_PAGE = 50;

/** Chip display order; statuses outside this list render after, as they come. */
const STATUS_ORDER = ["processing", "completed", "on-hold", "pending", "cancelled", "refunded", "failed"];

/** Badge tints for a CRM-side draft's own lifecycle (not a WooCommerce status). */
const DRAFT_STATUS_STYLE: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  sending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  sent: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  paid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  cancelled: "bg-muted text-muted-foreground line-through",
  expired: "bg-muted text-muted-foreground",
};

/** "bacs" / "ppcp-gateway" → "bacs" / "ppcp gateway" (rendered capitalized). */
const prettySlug = (s: string) => s.replace(/[-_]+/g, " ");

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    from?: string;
    to?: string;
    offset?: string;
    company?: string;
    limit?: string;
  }>;
}) {
  const viewer = await requirePageUser(); // deactivated users keep a valid cookie — don't render customer PII
  // Drafts are commerce-gated; don't advertise a create path a role can't follow.
  const canDraft = (ROLE_SETS.commerceSalesUp as string[]).includes(viewer.role);
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const status = sp.status?.trim() || undefined;
  const from = sp.from?.trim() || undefined;
  const to = sp.to?.trim() || undefined;
  const company = sp.company?.trim() || undefined;
  const offset = Math.max(Number(sp.offset) || 0, 0);
  // Rows per page, chosen by the operator. Clamped to the offered sizes so a
  // hand-edited URL can't ask the database for an unbounded page.
  const limit = PAGE_SIZES.includes(Number(sp.limit)) ? Number(sp.limit) : DEFAULT_PAGE;

  // Orders being built in the CRM live on this page too, behind their own chip —
  // there is one Orders screen, not a separate "drafts" area. `drafts` is a
  // pseudo-status: WooCommerce has no status by that name, so it can't collide.
  const showDrafts = canDraft && sp.status === "drafts";
  const [{ rows: orders, total }, statusCounts, currency, transport, drafts] = await Promise.all([
    listOrders({ q, status, from, to, company, limit, offset }),
    orderStatusCounts({ q, from, to, company }),
    storeCurrency(),
    // Resolved here so "Create new order" can say up front whether the shop can
    // actually take the order — cheaper to learn now than after building it.
    canDraft ? checkWpTransport(WP_CREATE_ORDER_MIN_PLUGIN_VERSION) : Promise.resolve(null),
    canDraft ? listDraftViews() : Promise.resolve([]),
  ]);

  const chips = [...statusCounts].sort((a, b) => {
    const ia = STATUS_ORDER.indexOf(a.status);
    const ib = STATUS_ORDER.indexOf(b.status);
    return (ia === -1 ? STATUS_ORDER.length : ia) - (ib === -1 ? STATUS_ORDER.length : ib);
  });
  const allCount = chips.reduce((n, c) => n + c.count, 0);
  const filtered = Boolean(q || status || from || to || company);

  const href = (over: { status?: string; offset?: number; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (company) p.set("company", company);
    const st = over.status !== undefined ? over.status : (status ?? "");
    if (st) p.set("status", st);
    if (over.offset) p.set("offset", String(over.offset));
    // Carry the chosen page size across every link, but keep the default out of
    // the URL so the common case stays clean.
    const lim = over.limit !== undefined ? over.limit : limit;
    if (lim !== DEFAULT_PAGE) p.set("limit", String(lim));
    const qs = p.toString();
    return qs ? `/orders?${qs}` : "/orders";
  };

  return (
    <div>
      <PageHeader
        title="Orders"
        description="Every order imported from your WooCommerce store — searchable, filterable by status and date, with the customer and company each one belongs to. Read-only: orders are managed in the store itself."
      >
        {canDraft ? (
          <CreateOrderButton
            store={transport ? { ready: transport.available, detail: transport.detail, siteUrl: transport.siteUrl } : undefined}
          />
        ) : null}
        <DateRangePicker label="Order date" />
        <form className="relative">
          <RiSearchLine className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input name="q" defaultValue={q} placeholder="Search orders…" className="w-56 pl-8" />
          {from ? <input type="hidden" name="from" value={from} /> : null}
          {to ? <input type="hidden" name="to" value={to} /> : null}
          {status ? <input type="hidden" name="status" value={status} /> : null}
          {company ? <input type="hidden" name="company" value={company} /> : null}
        </form>
      </PageHeader>

      <div className="mb-3 text-sm text-muted-foreground">
        {showDrafts ? (
          <>
            {formatNumber(drafts.length)} order{drafts.length === 1 ? "" : "s"} being built in the CRM. They only exist
            here until you create them in your store.
          </>
        ) : filtered ? (
          <>
            {formatNumber(total)} match{total === 1 ? "" : "es"}
            {q ? <> for “{q}”</> : null}
            {company ? <> at <span className="font-medium text-foreground">{company}</span></> : null} ·{" "}
            <Link href="/orders" className="text-primary hover:underline">clear</Link>
          </>
        ) : (
          <>{formatNumber(total)} order{total === 1 ? "" : "s"} imported from your store</>
        )}
      </div>

      {chips.length > 0 ? (
        <div className="mb-4 flex flex-wrap gap-1.5">
          <Link
            href={href({ status: "" })}
            className={cn(
              "rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
              !status ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
            )}
          >
            All <span className="tabular-nums opacity-70">{formatNumber(allCount)}</span>
          </Link>
          {chips.map((c) => (
            <Link
              key={c.status}
              href={href({ status: c.status })}
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs font-medium capitalize transition-colors",
                status === c.status ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {c.status} <span className="tabular-nums opacity-70">{formatNumber(c.count)}</span>
            </Link>
          ))}
          {canDraft ? (
            <Link
              href={href({ status: "drafts" })}
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
                showDrafts ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              In progress <span className="tabular-nums opacity-70">{formatNumber(drafts.length)}</span>
            </Link>
          ) : null}
        </div>
      ) : null}

      {showDrafts ? (
        drafts.length === 0 ? (
          <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            Nothing in progress. Use <strong>Create new order</strong> above to start one.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Draft</th>
                  <th className="px-4 py-2 font-medium">Customer</th>
                  <th className="px-4 py-2 text-right font-medium">Items</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {drafts.map((d) => (
                  <tr key={d.id} className="transition-colors hover:bg-muted/40">
                    <td className="px-4 py-2.5">
                      <Link href={`/orders/drafts/${d.id}`} className="font-medium text-primary hover:underline">
                        Draft #{d.id}
                      </Link>
                      {d.wooOrderId ? (
                        <Link href={`/orders/${d.wooOrderId}`} className="block text-xs text-muted-foreground hover:underline">
                          Order #{d.wooOrderId}
                        </Link>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      {d.customerName ?? d.customerKey ?? <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(d.itemCount)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(d.total, d.currency || currency)}</td>
                    <td className="px-4 py-2.5">
                      <Badge className={cn("capitalize", DRAFT_STATUS_STYLE[d.status] ?? "")}>{d.status}</Badge>
                      {/* What the store says, when it differs — the draft's own
                          status can lag a missed push, and "sent" next to an
                          order the customer already paid is the kind of thing
                          that gets chased twice. */}
                      {d.storeStatus && d.storeStatus !== d.status ? (
                        <span className="ml-1.5 text-xs capitalize text-muted-foreground">
                          store: {d.storeStatus}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{formatDate(d.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : orders.length === 0 ? (
        <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          {filtered ? (
            "No orders match these filters."
          ) : (
            <>
              No orders yet. Orders appear here once your WooCommerce store has been imported or synced — run
              it from <strong>Settings → Data</strong>, then they&apos;ll show up automatically.
            </>
          )}
        </div>
      ) : (
        // overflow-x-auto (not hidden) + no per-breakpoint column hiding: on a
        // narrow screen every column — including Date — stays reachable by
        // scrolling, matching the contacts-table decision.
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Order #</th>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 text-right font-medium">Items</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Payment</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {orders.map((o) => {
                const refunded = Number(o.refundedTotal) > 0;
                return (
                  <tr key={o.id} className="transition-colors hover:bg-muted/40">
                    <td className="px-4 py-2.5">
                      <Link href={`/orders/${o.id}`} className="block font-medium tabular-nums text-primary hover:underline">
                        #{o.number ?? o.id}
                      </Link>
                      {o.createdVia ? (
                        <span className="block text-xs capitalize text-muted-foreground">{prettySlug(o.createdVia)}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="block whitespace-nowrap">{formatDate(o.dateCreated)}</span>
                      <span className="block text-xs text-muted-foreground">{formatRelative(o.dateCreated)}</span>
                    </td>
                    <td className="max-w-[260px] px-4 py-2.5">
                      {o.customerKey ? (
                        <Link href={`/contacts/${encodeURIComponent(o.customerKey)}`} className="block truncate font-medium hover:underline">
                          {o.customerName ?? o.customerKey}
                        </Link>
                      ) : (
                        <span className="block truncate font-medium">{o.customerName ?? "Guest"}</span>
                      )}
                      {o.customerKey && o.customerName !== o.customerKey ? (
                        <span className="block truncate text-xs text-muted-foreground">{o.customerKey}</span>
                      ) : null}
                      {o.company ? (
                        <Link
                          href={`/companies/${encodeURIComponent(o.company)}`}
                          className="block truncate text-xs text-muted-foreground hover:underline"
                        >
                          {o.company}
                        </Link>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatNumber(o.itemsCount)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="block font-medium tabular-nums">{formatCurrency(o.total, currency)}</span>
                      {refunded ? (
                        <span className="block text-xs tabular-nums text-red-600 dark:text-red-400">
                          −{formatCurrency(o.refundedTotal, currency)} refunded
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge className={cn("capitalize", orderStatusBadgeClass(o.status))}>
                        {o.status ?? "—"}
                      </Badge>
                    </td>
                    <td className="max-w-[160px] truncate px-4 py-2.5 text-xs capitalize text-muted-foreground">
                      {o.paymentMethod ? prettySlug(o.paymentMethod) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!showDrafts && total > 0 ? (
        <TablePagination
          summary={
            <>
              {formatNumber(offset + 1)}–{formatNumber(Math.min(offset + limit, total))} of {formatNumber(total)} orders
            </>
          }
          pageSize={limit}
          pageSizeHref={(n) => href({ limit: n })}
          prevHref={href({ offset: Math.max(offset - limit, 0) })}
          nextHref={href({ offset: offset + limit })}
          prevDisabled={offset <= 0}
          nextDisabled={offset + limit >= total}
        />
      ) : null}
    </div>
  );
}
