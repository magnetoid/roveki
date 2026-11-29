import Link from "next/link";
import { companyHref } from "@/lib/crm/company-links";
import { isPluginEnabled } from "@/lib/plugins";
import { RiSearchLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { CreateOrderButton } from "./create-order-button";
import { DateRangePicker } from "@/components/date-range-picker";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { TablePagination, PAGE_SIZES } from "@/components/ui/table-pagination";
import { AnswerLine } from "@/components/briefing/notices";
import { ChipRow, type ChipGroup, type ChipLink } from "@/components/briefing/chips";
import { TONE_TEXT } from "@/components/briefing/tone";
import { requirePageUser } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { listOrders, orderStatusCounts } from "@/lib/crm/orders";
import { draftOriginForOrders, listDraftViews } from "@/lib/crm/order-drafts";
import { checkWpTransport } from "@/lib/wp/actions/channel";
import { WP_CREATE_ORDER_MIN_PLUGIN_VERSION } from "@/lib/wp/actions/create-order";
import { storeCurrency } from "@/lib/analytics/queries";
import { defaultAnalyticsConfig } from "@/lib/analytics/config";
import { draftsAnswer, ordersAnswer } from "@/lib/analytics/orders-copy";
import { formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";
import { orderStatusBadgeClass, orderStatusLabel } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const DEFAULT_PAGE = 50;

/**
 * The two chip groups. An order that failed, is on hold or was refunded is one
 * somebody has to do something about; the rest are the store working normally.
 * Splitting them is the whole point of this screen — in one flat row of nine
 * equal pills the four that matter are indistinguishable from the 1,300 that
 * don't. Any status outside BOTH lists still renders, in the calm row, so a
 * status WooCommerce or a plugin adds later never silently disappears.
 */
const ATTENTION_STATUSES = ["failed", "on-hold", "refunded"] as const;
const CALM_STATUSES = ["completed", "processing", "pending", "cancelled"];
const NAMED_STATUSES = new Set<string>([...ATTENTION_STATUSES, ...CALM_STATUSES]);
const ATTENTION_SET = new Set<string>(ATTENTION_STATUSES);

/** Badge tints for a CRM-side draft's own lifecycle (not a WooCommerce status). */
const DRAFT_STATUS_STYLE: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  sending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  sent: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  paid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  cancelled: "bg-muted text-muted-foreground line-through",
  expired: "bg-muted text-muted-foreground",
};

/** "bacs" / "ppcp-gateway" → "bacs" / "ppcp gateway". The payment column
 *  capitalizes it; the origin sub-label keeps it lowercase, as a caption. */
const prettySlug = (s: string) => s.replace(/[-_]+/g, " ");

/** Column gutters that line up with the card's own 18px padding. */
const TH = "px-4 py-2.5 font-semibold first:pl-[18px] last:pr-[18px]";
const TD = "px-4 py-2.5 align-top first:pl-[18px] last:pr-[18px]";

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
  const [{ rows: orders, total }, statusCounts, currency, transport, drafts, companiesPluginOn] = await Promise.all([
    listOrders({ q, status, from, to, company, limit, offset }),
    orderStatusCounts({ q, from, to, company }),
    storeCurrency(),
    // Resolved here so "Create new order" can say up front whether the shop can
    // actually take the order — cheaper to learn now than after building it.
    canDraft ? checkWpTransport(WP_CREATE_ORDER_MIN_PLUGIN_VERSION) : Promise.resolve(null),
    canDraft ? listDraftViews() : Promise.resolve([]),
    isPluginEnabled("companies"),
  ]);

  // Which of the orders ON THIS PAGE started as a CRM draft. `created_via` can't
  // answer that — an order our own plugin creates arrives tagged like any other
  // integration — so provenance comes from the draft's own link, one indexed
  // lookup over the ≤200 ids already fetched.
  const draftOrigin =
    canDraft && !showDrafts && orders.length > 0
      ? await draftOriginForOrders(orders.map((o) => o.id))
      : new Set<number>();

  const byStatus = new Map(statusCounts.map((c) => [c.status, c]));
  const countOf = (s: string) => byStatus.get(s)?.count ?? 0;
  const allCount = statusCounts.reduce((n, c) => n + c.count, 0);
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

  /* ---- the answer ------------------------------------------------------ */

  // Money over the PAID statuses only, and labelled as such in the sentence. The
  // sum of every chip's total would be gross across cancelled, failed and
  // refunded orders — the biggest number on the screen meaning nothing anyone
  // could name (ADR 0011).
  const paidTotal = statusCounts
    .filter((c) => defaultAnalyticsConfig.paidStatuses.includes(c.status))
    .reduce((sum, c) => sum + (Number(c.total) || 0), 0);

  // The filters, named the way the sentence reads them. `from`/`to` are one
  // filter to a reader even though they are two params.
  const activeFilters: string[] = [];
  if (q) activeFilters.push(`a search for “${q}”`);
  if (from || to) activeFilters.push("an order-date range");
  if (company) activeFilters.push(`“${company}”`);
  if (status && !showDrafts) activeFilters.push(`status ${orderStatusLabel(status)}`);

  const answer = ordersAnswer({
    shown: total,
    inScope: allCount,
    activeFilters,
    paidMoney: paidTotal > 0 ? formatCurrency(paidTotal, currency, 0) : null,
    paidStatusLabels: defaultAnalyticsConfig.paidStatuses.map(orderStatusLabel),
    failed: countOf("failed"),
    onHold: countOf("on-hold"),
    refunded: countOf("refunded"),
  });
  const draftCopy = draftsAnswer(drafts.length);

  /* ---- the chip bar ----------------------------------------------------- */

  const chipFor = (s: string, tone?: ChipLink["tone"]): ChipLink => ({
    key: s,
    label: orderStatusLabel(s),
    href: href({ status: s }),
    count: countOf(s),
    tone,
    active: status === s,
  });

  // A zero-count attention status is not in `statusCounts` at all (the GROUP BY
  // only returns statuses that exist), so the tinted cluster lights up only when
  // there is genuinely something in it — and says so plainly when there isn't.
  const attentionChips = ATTENTION_STATUSES.filter((s) => countOf(s) > 0).map((s) =>
    chipFor(s, s === "on-hold" ? "warn" : "risk"),
  );

  const groups: ChipGroup[] = [
    { label: "Needs attention", chips: attentionChips, emptyLabel: "Nothing needs attention" },
    {
      chips: [
        {
          key: "all",
          label: "All",
          href: href({ status: "" }),
          // With no status chip active this IS the listed set, so the chip and
          // the sentence above quote the same figure. Under a status chip the
          // only status-agnostic count available is the chip-row sum, which
          // skips the (vanishingly rare) orders with no status at all.
          count: status ? allCount : total,
          active: !status,
        },
        ...CALM_STATUSES.filter((s) => byStatus.has(s)).map((s) => chipFor(s)),
        // Anything WooCommerce or a plugin calls a status that this screen has
        // never heard of, in count order. Never hidden.
        ...statusCounts.filter((c) => !NAMED_STATUSES.has(c.status)).map((c) => chipFor(c.status)),
      ],
    },
  ];

  // Dashed, and outside the two WooCommerce groups, because a draft is not a
  // store status — these orders exist only in the CRM.
  const draftChip = canDraft ? (
    <Link
      href={href({ status: "drafts" })}
      aria-current={showDrafts ? "page" : undefined}
      title="Orders assembled in the CRM. They exist only here until you create them in the store."
      className={cn(
        "inline-flex items-center gap-[7px] rounded-[7px] border border-dashed px-3 py-[5px] text-12p5 font-medium transition-colors",
        showDrafts ? "border-foreground bg-foreground text-background" : "text-foreground hover:bg-accent",
      )}
    >
      In progress
      <span className={cn("tabular-nums", showDrafts ? "opacity-60" : "text-muted-foreground")}>
        {formatNumber(drafts.length)}
      </span>
    </Link>
  ) : null;

  // Nothing at all to filter: no chip bar, just the empty state and how to fill it.
  const showChipBar = allCount > 0 || drafts.length > 0;

  return (
    <div className="space-y-4">
      {/* No title/description: /orders has an exact PAGE_HELP entry, so the app
          shell's PageIntro already renders the h1 and the summary — passing them
          here would be dead text, since PageHeader suppresses both. */}
      <PageHeader>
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

      {/* The computed standfirst: how big the book is, what it is worth, and what
          in it needs somebody. Wording lives in lib/analytics/orders-copy.ts and
          is unit-tested — narrated prose is computed, never written at request
          time (ADR 0016). */}
      {showDrafts ? (
        <AnswerLine lead={draftCopy.leadStrong}>{draftCopy.leadRest}</AnswerLine>
      ) : (
        <AnswerLine lead={answer.leadStrong}>
          {answer.leadRest} <span className="text-muted-foreground/85">{answer.basis}</span>
          {answer.clearable ? (
            <>
              {" "}
              <Link href="/orders" className="font-medium text-primary hover:underline">
                Clear filters
              </Link>
            </>
          ) : null}
        </AnswerLine>
      )}

      {/* One card: filters, rows and the page footer read as a single object. */}
      <section className="overflow-hidden rounded-[10px] border bg-card">
        {showChipBar ? (
          <div className="border-b px-[18px] py-3">
            <ChipRow groups={groups} trailing={draftChip} />
          </div>
        ) : null}

        {showDrafts ? (
          drafts.length === 0 ? (
            <div className="px-[18px] py-8 text-sm text-muted-foreground">
              Use <strong>Create new order</strong> above to start one.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-13">
                <thead className="border-b bg-muted/30 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                  <tr>
                    <th className={cn(TH, "min-w-[120px]")}>Draft</th>
                    <th className={TH}>Customer</th>
                    <th className={cn(TH, "min-w-[64px] text-right")}>Items</th>
                    <th className={cn(TH, "min-w-[110px] text-right")}>Total</th>
                    <th className={cn(TH, "min-w-[120px]")}>Status</th>
                    <th className={cn(TH, "min-w-[110px]")}>Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {drafts.map((d) => (
                    <tr key={d.id} className="transition-colors hover:bg-muted/40">
                      <td className={TD}>
                        <Link href={`/orders/drafts/${d.id}`} className="font-medium text-primary hover:underline">
                          Draft #{d.id}
                        </Link>
                        {d.wooOrderId ? (
                          <Link
                            href={`/orders/${d.wooOrderId}`}
                            className="block text-11p5 text-muted-foreground hover:underline"
                          >
                            Order #{d.wooOrderId}
                          </Link>
                        ) : null}
                      </td>
                      <td className={TD}>
                        {d.customerName ?? d.customerKey ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(TD, "text-right tabular-nums")}>{formatNumber(d.itemCount)}</td>
                      <td className={cn(TD, "text-right font-medium tabular-nums")}>
                        {formatCurrency(d.total, d.currency || currency)}
                      </td>
                      <td className={TD}>
                        <Badge className={cn("capitalize", DRAFT_STATUS_STYLE[d.status] ?? "")}>{d.status}</Badge>
                        {/* What the store says, when it differs — the draft's own
                            status can lag a missed push, and "sent" next to an
                            order the customer already paid is the kind of thing
                            that gets chased twice. */}
                        {d.storeStatus && d.storeStatus !== d.status ? (
                          <span className="ml-1.5 text-11p5 text-muted-foreground">
                            store: {orderStatusLabel(d.storeStatus)}
                          </span>
                        ) : null}
                      </td>
                      <td className={cn(TD, "whitespace-nowrap text-muted-foreground")}>{formatDate(d.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : orders.length === 0 ? (
          <div className="px-[18px] py-8 text-sm text-muted-foreground">
            {filtered ? (
              <>
                Nothing here. Widen the filters above, or{" "}
                <Link href="/orders" className="font-medium text-primary hover:underline">
                  clear them
                </Link>
                .
              </>
            ) : (
              <>
                Orders appear here once your WooCommerce store has been imported or synced — run it from{" "}
                <strong>Settings → Data</strong>, then they&apos;ll show up automatically.
              </>
            )}
          </div>
        ) : (
          // overflow-x-auto (not hidden) + no per-breakpoint column hiding: on a
          // narrow screen every column — including Date — stays reachable by
          // scrolling, matching the contacts-table decision.
          <div className="overflow-x-auto">
            <table className="w-full text-13">
              <thead className="border-b bg-muted/30 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <tr>
                  <th className={cn(TH, "min-w-[104px]")}>Order</th>
                  <th className={cn(TH, "min-w-[112px]")}>Date</th>
                  <th className={TH}>Customer</th>
                  <th className={cn(TH, "min-w-[64px] text-right")}>Items</th>
                  <th className={cn(TH, "min-w-[112px] text-right")}>Total</th>
                  <th className={cn(TH, "min-w-[110px]")}>Status</th>
                  <th className={cn(TH, "min-w-[104px]")}>Payment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {orders.map((o) => {
                  const refunded = Number(o.refundedTotal) > 0;
                  const fromDraft = draftOrigin.has(o.id);
                  const origin = fromDraft ? "crm draft" : o.createdVia ? prettySlug(o.createdVia) : null;
                  return (
                    <tr
                      key={o.id}
                      className={cn(
                        "transition-colors hover:bg-muted/40",
                        // The row itself carries the flag, so an order that needs
                        // somebody is visible while scanning rather than only
                        // after reading its status pill.
                        ATTENTION_SET.has(o.status ?? "") && "bg-destructive/[0.04]",
                      )}
                    >
                      <td className={TD}>
                        <Link
                          href={`/orders/${o.id}`}
                          className="block font-medium tabular-nums text-primary hover:underline"
                        >
                          #{o.number ?? o.id}
                        </Link>
                        {origin ? (
                          <span
                            title={fromDraft ? "Created from a CRM draft" : "Where this order was placed"}
                            className="block lowercase text-11p5 text-muted-foreground"
                          >
                            {origin}
                          </span>
                        ) : null}
                      </td>
                      <td className={cn(TD, "whitespace-nowrap")}>
                        <span className="block">{formatDate(o.dateCreated)}</span>
                        <span className="block text-11p5 text-muted-foreground">
                          {formatRelative(o.dateCreated)}
                        </span>
                      </td>
                      <td className={cn(TD, "max-w-[260px]")}>
                        {o.customerKey ? (
                          <Link
                            href={`/contacts/${encodeURIComponent(o.customerKey)}`}
                            className="block truncate font-medium hover:underline"
                          >
                            {o.customerName ?? o.customerKey}
                          </Link>
                        ) : (
                          <span className="block truncate font-medium">{o.customerName ?? "Guest"}</span>
                        )}
                        {o.customerKey && o.customerName !== o.customerKey ? (
                          <span className="block truncate text-11p5 text-muted-foreground">{o.customerKey}</span>
                        ) : null}
                        {/* The account the order belongs to. Kept even though a
                            row is tight: it is the only path from an order to its
                            company 360 on this screen. */}
                        {o.company ? (
                          companiesPluginOn ? (
                            <Link
                              href={companyHref(o.company, true) ?? "#"}
                              className="block truncate text-11p5 text-muted-foreground hover:underline"
                            >
                              {o.company}
                            </Link>
                          ) : (
                            <span className="block truncate text-11p5 text-muted-foreground">{o.company}</span>
                          )
                        ) : null}
                      </td>
                      <td className={cn(TD, "text-right tabular-nums")}>{formatNumber(o.itemsCount)}</td>
                      <td className={cn(TD, "text-right")}>
                        <span className="block font-semibold tabular-nums">{formatCurrency(o.total, currency)}</span>
                        {refunded ? (
                          <span
                            title="Refunded back to the customer, recorded in the store"
                            className={cn("block text-11p5 tabular-nums", TONE_TEXT.risk)}
                          >
                            −{formatCurrency(o.refundedTotal, currency)} refunded
                          </span>
                        ) : null}
                      </td>
                      <td className={TD}>
                        <Badge className={orderStatusBadgeClass(o.status)}>{orderStatusLabel(o.status)}</Badge>
                      </td>
                      <td className={cn(TD, "max-w-[160px] truncate text-xs capitalize text-muted-foreground")}>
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
            variant="footer"
            summary={
              <>
                {formatNumber(offset + 1)}–{formatNumber(Math.min(offset + limit, total))} of {formatNumber(total)}{" "}
                orders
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
      </section>
    </div>
  );
}
