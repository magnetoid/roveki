"use client";

/**
 * The column registry — one entry per column, in the order the canvas puts
 * them — plus which are mandatory, which show by default, and how a saved set
 * of keys is sanitised back into a visible set.
 */
import { type ReactNode } from "react";
import Link from "next/link";
import { QuickEditRowButton } from "@/components/customers/quick-edit-contact";
import { LogCallButton } from "@/components/customers/log-call-button";
import { Badge } from "@/components/ui/badge";
import { MicroBar } from "@/components/briefing/bars";
import { StatusDot } from "@/components/briefing/chips";
import { TONE_TEXT } from "@/components/briefing/tone";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import {
  formatCurrency,
  formatNumber,
  formatDate,
  formatRelative,
  initials,
  toNumber,
} from "@/lib/format";
import { FREQUENCY_BAND_SHORT, REORDER_LABELS, lifecycleBadgeClass } from "@/lib/ui/labels";
import { CONTACT_COLUMN_KEYS } from "@/lib/crm/preferences-constants";
import { callOutcomeLabel, callOutcomeClass } from "@/lib/crm/constants";
import type { CustomerListRow } from "@/lib/analytics/queries";
import {
  HEALTH_DOT,
  REORDER_TONE,
  dash,
  identity,
  name,
  churnClass,
  PipelineStageCell,
  OpenDealBadge,
  ContactCallCell,
  ReorderDueCell,
} from "./cells";

export interface Column {
  key: string;
  label: string;
  help?: string;
  thClass?: string;
  tdClass?: string;
  /** When set, the header gets a high/low sort control that drives ?sort=&dir=
   * (server-side sort). Value = the key listCustomers' SORT_COLUMNS understands. */
  sortKey?: string;
  cell: (r: CustomerListRow, currency: string, ctx: CellContext) => ReactNode;
}

/**
 * Facts about the PAGE a cell is being drawn on, for cells that show a share
 * rather than a value. The spend bar is scaled to the biggest spender on the
 * current page, not to the whole book: a page of small accounts should still
 * show its own shape, and scaling to a store-wide maximum would flatten every
 * row on every page after the first into an invisible sliver.
 */
export interface CellContext {
  maxSpent: number;
}

/** Column registry in fixed display order. Keys mirror CONTACT_COLUMN_KEYS. The
 * "name" column is mandatory and never appears in the picker. */
export const COLUMNS: Column[] = [
  {
    key: "name",
    label: "Contact",
    help: METRIC_HELP.customerName,
    cell: (r) => (
      <div className="flex items-center gap-3">
        {/* Look C's initials avatar. Decoration: the name beside it is the label. */}
        <span
          data-slot="contact-avatar"
          aria-hidden="true"
          className="flex size-8.5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
        >{initials(identity(r).title)}</span>
        <Link href={`/contacts/${encodeURIComponent(r.customerKey)}`} className="block min-w-0 flex-1 hover:underline">
          <div className="font-medium">
            {identity(r).title}
            {r.source === "manual" || r.source === "subscriber" ? (
              <Badge
                variant="outline"
                className={`ml-1.5 px-1 py-0 align-middle text-2xs font-normal ${
                  r.source === "subscriber" ? "border-sky-500/30 text-sky-600 dark:text-sky-400" : "text-muted-foreground"
                }`}
              >
                {r.source}
              </Badge>
            ) : null}
          </div>
          <div className="text-xs text-muted-foreground">{identity(r).sub}</div>
        </Link>
        {/* Inline row actions — quick-edit + log-call, borderless icons. Quick-edit
            lazily loads the contact's fields so a save never clobbers hidden values. */}
        <div className="flex items-center">
          <QuickEditRowButton customerKey={r.customerKey} name={name(r)} />
          <LogCallButton iconOnly customerKey={r.customerKey} contactName={name(r)} contactPhone={r.phone} />
        </div>
      </div>
    ),
  },
  {
    key: "lifecycle",
    label: "Lifecycle",
    help: METRIC_HELP.lifecycle,
    cell: (r) =>
      r.lifecycleStage ? (
        <Badge className={lifecycleBadgeClass(r.lifecycleStage)}>
          <span className="size-1.5 rounded-full bg-current" aria-hidden />
          {r.lifecycleStage}
        </Badge>
      ) : (
        "—"
      ),
  },
  {
    key: "band",
    label: "Band",
    help: METRIC_HELP.band,
    tdClass: "text-sm",
    cell: (r) => (r.frequencyBand ? FREQUENCY_BAND_SHORT[r.frequencyBand] ?? r.frequencyBand : "—"),
  },
  {
    key: "spent",
    label: "Spend",
    help: METRIC_HELP.spent,
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "totalSpent",
    cell: (r, currency, ctx) => {
      // toNumber returns null for an unparseable value; a row with no spend is
      // a zero-width bar, not a crash.
      const spent = toNumber(r.totalSpent) ?? 0;
      return (
        <div className="flex flex-col items-end gap-1">
          <span>{formatCurrency(r.totalSpent, currency)}</span>
          <MicroBar
            className="h-[3px] w-16"
            pct={ctx.maxSpent > 0 ? (spent / ctx.maxSpent) * 100 : 0}
            title={`Share of the biggest spender on this page`}
          />
        </div>
      );
    },
  },
  {
    key: "orders",
    label: "Orders",
    help: METRIC_HELP.orders,
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "ordersCount",
    cell: (r) => formatNumber(r.ordersCount),
  },
  {
    key: "recency",
    label: "Last order",
    help: METRIC_HELP.recency,
    tdClass: "whitespace-nowrap text-label",
    sortKey: "recencyDays",
    // "62 days ago", not "62d": the column is read, not scanned, and the
    // canvases spell it out. "never" for an account with no order at all.
    cell: (r) => (r.lastOrderAt ? formatRelative(r.lastOrderAt) : "never"),
  },
  {
    key: "nextOrder",
    label: "Reorder due",
    help: METRIC_HELP.nextOrder,
    sortKey: "daysUntilDue",
    cell: (r) => <ReorderDueCell r={r} />,
  },
  {
    key: "pipeline",
    label: "Pipeline",
    // A live deal is the source of truth: show its stage (read-only, links to the
    // deal). Only contacts with no open deal get the inline manual stage editor.
    cell: (r) =>
      r.openDeal ? (
        <OpenDealBadge customerKey={r.customerKey} deal={r.openDeal} />
      ) : (
        <PipelineStageCell customerKey={r.customerKey} initial={r.pipelineStage} />
      ),
  },
  {
    key: "call",
    label: "Call",
    cell: (r) => <ContactCallCell phone={r.phone} />,
  },
  {
    key: "clv",
    label: "Pred. CLV",
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "predictedClv",
    cell: (r, currency) => (r.predictedClv != null ? formatCurrency(r.predictedClv, currency) : dash),
  },
  {
    key: "churn",
    label: "Churn",
    thClass: "text-right",
    tdClass: "text-right",
    sortKey: "churnRisk",
    cell: (r) =>
      r.churnRisk != null ? (
        <span className={`inline-flex rounded-full px-1.5 py-0.5 text-xs font-medium tabular-nums ${churnClass(r.churnRisk)}`}>
          {r.churnRisk}%
        </span>
      ) : (
        dash
      ),
  },
  {
    key: "rfm",
    label: "RFM",
    help: METRIC_HELP.rfm,
    cell: (r) => (
      <>
        <span className="text-sm">{r.rfmSegment ?? "—"}</span>
        <span className="ml-1 text-xs text-muted-foreground">{r.rfmScore}</span>
      </>
    ),
  },
  {
    key: "health",
    label: "Health",
    thClass: "text-right",
    tdClass: "text-right",
    cell: (r) =>
      r.healthScore != null ? (
        <span className="inline-flex items-center gap-1.5" title={r.healthStatus ?? ""}>
          <span className={`inline-block size-2 rounded-full ${HEALTH_DOT[r.healthStatus ?? ""] ?? "bg-muted-foreground"}`} />
          <span className="tabular-nums text-sm">{r.healthScore}</span>
        </span>
      ) : (
        dash
      ),
  },
  {
    key: "lastContact",
    label: "Last contact",
    thClass: "text-right",
    tdClass: "text-right text-sm",
    sortKey: "last_contacted",
    cell: (r) => (r.lastContactedAt ? formatRelative(r.lastContactedAt) : dash),
  },
  {
    // Requested by Harry (feedback #22): Chelsie logs an outcome on every call
    // and there was nowhere to see it without opening each contact.
    //
    // This is the last CALL, which is deliberately not the same thing as the
    // "Last contact" column beside it — that one counts any outbound touch, so a
    // campaign email can be more recent than the call. When the two dates differ
    // the badge carries its own date, rather than letting the neighbouring column
    // imply a date this outcome does not have.
    key: "callOutcome",
    label: "Last call",
    tdClass: "text-sm",
    cell: (r) => {
      if (!r.lastCall) return dash;
      const sameDay =
        r.lastContactedAt != null && formatDate(r.lastContactedAt) === formatDate(r.lastCall.at);
      return (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${callOutcomeClass(r.lastCall.outcome)}`}>
            {callOutcomeLabel(r.lastCall.outcome)}
          </span>
          {!sameDay && <span className="text-xs text-muted-foreground">{formatDate(r.lastCall.at)}</span>}
        </span>
      );
    },
  },
  {
    key: "reorder",
    label: "Reorder",
    help: METRIC_HELP.reorder,
    cell: (r) =>
      r.reorderStatus && r.reorderStatus !== "unknown" ? (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <StatusDot tone={REORDER_TONE[r.reorderStatus] ?? "neutral"} />
          <span className={TONE_TEXT[REORDER_TONE[r.reorderStatus] ?? "neutral"]}>
            {REORDER_LABELS[r.reorderStatus] ?? r.reorderStatus}
          </span>
        </span>
      ) : (
        dash
      ),
  },
];

export const ALL_KEYS = COLUMNS.map((c) => c.key);
// "name" is mandatory — always shown, never in the picker. It carries the
// quick-edit and log-call icons, so the separate "call" column is a preference,
// not a requirement.
export const MANDATORY = new Set(["name"]);
export const OPTIONAL = COLUMNS.filter((c) => !MANDATORY.has(c.key));
/** What a user sees before they have touched the Columns drawer: the eight the
 * design settled on, in its order. Showing all sixteen "so nothing is hidden"
 * hid everything — a row was too wide to read, and the columns that answer the
 * page's question (is this account due, and what is it worth) sat past the fold.
 * Everything else is one tick away in the drawer. */
export const DEFAULT_KEYS = ["name", "lifecycle", "band", "spent", "orders", "recency", "nextOrder"];

/** Sanitize a saved set of keys into a visible-set (always includes mandatory columns). */
export function normalize(keys: string[] | undefined): Set<string> {
  if (!keys) return new Set(DEFAULT_KEYS); // no preference yet → the designed set
  const valid = new Set(CONTACT_COLUMN_KEYS as readonly string[]);
  const next = new Set(keys.filter((k) => valid.has(k)));
  for (const k of MANDATORY) next.add(k);
  return next;
}
