"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { RiListCheck2, RiArrowDownSLine, RiArrowUpSLine, RiArrowUpDownLine, RiCheckLine, RiRefreshLine, RiFlowChart, RiFileCopyLine } from "@/lib/icons/remix-shim";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { QuickEditRowButton } from "@/components/customers/quick-edit-contact";
import { LogCallButton } from "@/components/customers/log-call-button";
import { RemoveMemberButton } from "@/components/segments/manual-members";
import { Badge } from "@/components/ui/badge";
import { MetricHint } from "@/components/metric-hint";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { formatCurrency, formatNumber, formatDate, formatDays } from "@/lib/format";
import { FREQUENCY_BAND_LABELS, REORDER_LABELS, lifecycleBadgeClass, reorderBadgeClass } from "@/lib/ui/labels";
import { CONTACT_COLUMN_KEYS } from "@/lib/crm/preferences-constants";
import {
  DEAL_STAGES,
  dealStageLabel,
  dealStageBadgeClass,
  dealStageDotClass,
  callOutcomeLabel,
  callOutcomeClass,
} from "@/lib/crm/constants";
import type { CustomerListRow, OpenDeal } from "@/lib/analytics/queries";

const HEALTH_DOT: Record<string, string> = {
  VIP: "bg-violet-500",
  Healthy: "bg-emerald-500",
  "Needs attention": "bg-amber-500",
  "At risk": "bg-rose-500",
  Churned: "bg-zinc-400",
};

function name(r: CustomerListRow): string {
  const n = `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim();
  return n || r.email || r.customerKey;
}

function churnClass(risk: number): string {
  if (risk < 34) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  if (risk < 67) return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-400";
}

const dash = <span className="text-muted-foreground">—</span>;

/** Inline pipeline-stage editor for a contacts-list row: a compact stage pill
 * that opens a small custom menu (base-ui is banned here) and PATCHes the
 * contact's profile. Optimistic — the pill updates immediately and reverts on
 * error, so re-sorting/refetching the whole page isn't needed. */
function PipelineStageCell({ customerKey, initial }: { customerKey: string; initial: string | null }) {
  const [stage, setStage] = useState<string | null>(initial);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function choose(next: string | null) {
    setOpen(false);
    if (next === stage) return;
    const prev = stage;
    setStage(next); // optimistic
    setSaving(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pipelineStage: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setStage(prev); // revert
      toast.error("Couldn't update stage");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={saving}
        aria-expanded={open}
        aria-label="Change pipeline stage"
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 disabled:opacity-50 ${
          stage ? dealStageBadgeClass(stage) : "border border-dashed text-muted-foreground"
        }`}
      >
        {stage ? dealStageLabel(stage) : "Set stage"}
        <RiArrowDownSLine className="size-3" />
      </button>
      {open ? (
        <div className="absolute left-0 z-40 mt-1 w-44 rounded-md border bg-popover p-1 shadow-lg">
          {DEAL_STAGES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => choose(s.value)}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
            >
              <span className="inline-flex items-center gap-2">
                <span className={`inline-block size-2 rounded-full ${dealStageDotClass(s.value)}`} />
                {s.label}
              </span>
              {stage === s.value ? <RiCheckLine className="size-3.5 text-muted-foreground" /> : null}
            </button>
          ))}
          {stage ? (
            <>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                onClick={() => choose(null)}
                className="w-full rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted"
              >
                Clear stage
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** When a contact has a live (open) deal, the pipeline column shows THAT deal's
 * stage — the source of truth — as a read-only badge linking to the contact's
 * deals, so the list never contradicts the Deals board. The stage is changed on
 * the deal itself, not inline here. */
function OpenDealBadge({ customerKey, deal }: { customerKey: string; deal: OpenDeal }) {
  return (
    <Link
      href={`/contacts/${encodeURIComponent(customerKey)}#deals`}
      title={`Open deal: ${deal.title} — click to view`}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 ${dealStageBadgeClass(deal.stage)}`}
    >
      <RiFlowChart className="size-3" />
      {dealStageLabel(deal.stage)}
    </Link>
  );
}

/** Contacts-list "Call" cell: the contact's phone as a click-to-dial link plus a
 * copy button. The Log-call action lives as an icon next to quick-edit in the
 * Customer column (feedback #13). */
function ContactCallCell({ phone }: { phone: string | null }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the number");
    }
  }

  return (
    <div className="flex items-center gap-2">
      {phone ? (
        // Dial link and copy button are SIBLINGS — an <a> nested inside a <button>
        // is invalid HTML and hydration-fragile.
        <span className="group inline-flex items-center gap-1 text-sm tabular-nums">
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="rounded px-1 py-0.5 text-foreground hover:bg-muted hover:underline">
            {phone}
          </a>
          <button
            type="button"
            onClick={copy}
            title={copied ? "Copied" : "Copy number"}
            aria-label="Copy number"
            className="rounded p-0.5 hover:bg-muted"
          >
            {copied ? (
              <RiCheckLine className="size-3.5 text-emerald-600" />
            ) : (
              <RiFileCopyLine className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            )}
          </button>
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">No number</span>
      )}
    </div>
  );
}

interface Column {
  key: string;
  label: string;
  help?: string;
  thClass?: string;
  tdClass?: string;
  /** When set, the header gets a high/low sort control that drives ?sort=&dir=
   * (server-side sort). Value = the key listCustomers' SORT_COLUMNS understands. */
  sortKey?: string;
  cell: (r: CustomerListRow, currency: string) => ReactNode;
}

/** Column registry in fixed display order. Keys mirror CONTACT_COLUMN_KEYS. The
 * "name" column is mandatory and never appears in the picker. */
const COLUMNS: Column[] = [
  {
    key: "name",
    label: "Customer",
    help: METRIC_HELP.customerName,
    cell: (r) => (
      <div className="flex items-center gap-2">
        <Link href={`/contacts/${encodeURIComponent(r.customerKey)}`} className="block min-w-0 flex-1 hover:underline">
          <div className="font-medium">
            {name(r)}
            {r.source === "manual" || r.source === "subscriber" ? (
              <Badge
                variant="outline"
                className={`ml-1.5 px-1 py-0 align-middle text-[10px] font-normal ${
                  r.source === "subscriber" ? "border-sky-500/30 text-sky-600 dark:text-sky-400" : "text-muted-foreground"
                }`}
              >
                {r.source}
              </Badge>
            ) : null}
          </div>
          <div className="text-xs text-muted-foreground">{r.email}</div>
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
    key: "orders",
    label: "Orders",
    help: METRIC_HELP.orders,
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "ordersCount",
    cell: (r) => formatNumber(r.ordersCount),
  },
  {
    key: "spent",
    label: "Spent (ex-VAT)",
    help: METRIC_HELP.spent,
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "totalSpent",
    cell: (r, currency) => formatCurrency(r.totalSpent, currency),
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
    key: "lifecycle",
    label: "Lifecycle",
    help: METRIC_HELP.lifecycle,
    cell: (r) => (r.lifecycleStage ? <Badge className={lifecycleBadgeClass(r.lifecycleStage)}>{r.lifecycleStage}</Badge> : "—"),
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
    key: "recency",
    label: "Recency",
    help: METRIC_HELP.recency,
    thClass: "text-right",
    tdClass: "text-right tabular-nums",
    sortKey: "recencyDays",
    cell: (r) => formatDays(r.recencyDays),
  },
  {
    key: "lastContact",
    label: "Last contact",
    thClass: "text-right",
    tdClass: "text-right text-sm",
    sortKey: "last_contacted",
    cell: (r) => (r.lastContactedAt ? formatDate(r.lastContactedAt) : dash),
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
    key: "band",
    label: "Band",
    help: METRIC_HELP.band,
    tdClass: "text-sm",
    cell: (r) => (r.frequencyBand ? FREQUENCY_BAND_LABELS[r.frequencyBand] ?? r.frequencyBand : "—"),
  },
  {
    key: "nextOrder",
    label: "Next order",
    help: METRIC_HELP.nextOrder,
    tdClass: "text-sm",
    sortKey: "daysUntilDue",
    cell: (r) => formatDate(r.predictedNextOrderAt),
  },
  {
    key: "reorder",
    label: "Reorder",
    help: METRIC_HELP.reorder,
    cell: (r) =>
      r.reorderStatus && r.reorderStatus !== "unknown" ? (
        <Badge className={reorderBadgeClass(r.reorderStatus)}>{REORDER_LABELS[r.reorderStatus] ?? r.reorderStatus}</Badge>
      ) : (
        dash
      ),
  },
];

const ALL_KEYS = COLUMNS.map((c) => c.key);
// "name" and "call" are mandatory — always shown, never in the picker. "call" is
// mandatory (not just default-on) so users whose saved preference predates the
// column still get it without a preferences backfill.
const MANDATORY = new Set(["name", "call"]);
const OPTIONAL = COLUMNS.filter((c) => !MANDATORY.has(c.key));

/** Sanitize a saved set of keys into a visible-set (always includes mandatory columns). */
function normalize(keys: string[] | undefined): Set<string> {
  if (!keys) return new Set(ALL_KEYS); // no preference yet → show everything
  const valid = new Set(CONTACT_COLUMN_KEYS as readonly string[]);
  const next = new Set(keys.filter((k) => valid.has(k)));
  for (const k of MANDATORY) next.add(k);
  return next;
}

/* ------------------------------------------------------------------ */
/* Shared column-visibility state — so the Columns button (in the page  */
/* header) and the table (below the filters) stay in sync.              */
/* ------------------------------------------------------------------ */

interface ColumnsCtx {
  visible: Set<string>;
  toggle: (key: string) => void;
  reset: () => void;
}
const Ctx = createContext<ColumnsCtx | null>(null);

function useColumns(): ColumnsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("ContactsColumns components must be inside <ContactsColumnsProvider>");
  return c;
}

export function ContactsColumnsProvider({
  initialColumns,
  children,
}: {
  initialColumns?: string[];
  children: ReactNode;
}) {
  const [visible, setVisible] = useState<Set<string>>(() => normalize(initialColumns));

  const persist = useCallback((next: Set<string>) => {
    const ordered = ALL_KEYS.filter((k) => next.has(k)); // save in display order
    fetch("/api/settings/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contactColumns: ordered }),
    })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => toast.error("Couldn't save your column choice"));
  }, []);

  const toggle = useCallback(
    (key: string) => {
      if (MANDATORY.has(key)) return; // mandatory columns can't be toggled off
      setVisible((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const reset = useCallback(() => {
    const next = new Set(ALL_KEYS);
    setVisible(next);
    persist(next);
  }, [persist]);

  const value = useMemo(() => ({ visible, toggle, reset }), [visible, toggle, reset]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The page-settings trigger — a right-hand slide-over with the column picker.
 * Place anywhere inside the provider (it lives in the page header, directly
 * under the app top bar). */
export function ColumnsButton() {
  const { visible, toggle, reset } = useColumns();
  const [open, setOpen] = useState(false);

  const shownCount = OPTIONAL.filter((c) => visible.has(c.key)).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <RiListCheck2 className="size-4 text-muted-foreground" />
        Page settings
        <span className="text-xs text-muted-foreground">
          {shownCount}/{OPTIONAL.length}
        </span>
      </button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Page settings">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-medium text-muted-foreground">Show columns</span>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <RiRefreshLine className="size-3.5" /> Reset
          </button>
        </div>
        <div className="my-1 h-px bg-border" />
        {OPTIONAL.map((c) => (
          <DrawerCheckRow key={c.key} label={c.label} checked={visible.has(c.key)} onToggle={() => toggle(c.key)} />
        ))}
      </SettingsDrawer>
    </>
  );
}

export function ContactsTable({
  rows,
  currency,
  colSpanWhenEmpty,
  removeFromSegmentId,
  emptyMessage,
}: {
  rows: CustomerListRow[];
  currency: string;
  colSpanWhenEmpty?: number;
  /** When set (a manual segment's id), each row gets a trailing remove-from-
   * segment button. A serializable prop — not a render callback — because the
   * segment page is a server component (function props can't cross the RSC
   * boundary). */
  removeFromSegmentId?: number;
  /** Override the empty-state copy (the default assumes the store-wide list). */
  emptyMessage?: string;
}) {
  const { visible } = useColumns();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const curSort = params.get("sort") ?? "totalSpent"; // matches listCustomers' default
  const curDir = params.get("dir") === "asc" ? "asc" : "desc";

  function sortBy(sortKey: string) {
    const next = new URLSearchParams(params.toString());
    // First click on a new column sorts high→low; clicking the active column flips.
    const dir = curSort === sortKey ? (curDir === "desc" ? "asc" : "desc") : "desc";
    next.set("sort", sortKey);
    next.set("dir", dir);
    next.delete("page"); // re-sort returns to page 1
    router.push(`${pathname}?${next.toString()}`);
  }

  const shownCols = useMemo(() => COLUMNS.filter((c) => visible.has(c.key)), [visible]);

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            {shownCols.map((c) => {
              const labelNode = c.help ? <MetricHint label={c.label} help={c.help} /> : <span>{c.label}</span>;
              if (!c.sortKey) {
                return (
                  <TableHead key={c.key} className={c.thClass}>
                    {labelNode}
                  </TableHead>
                );
              }
              const active = curSort === c.sortKey;
              return (
                <TableHead key={c.key} className={c.thClass}>
                  <span className="inline-flex items-center gap-1">
                    {labelNode}
                    <button
                      type="button"
                      onClick={() => sortBy(c.sortKey!)}
                      aria-label={`Sort by ${c.label} ${active && curDir === "desc" ? "ascending" : "descending"}`}
                      className={`rounded p-0.5 hover:text-foreground ${active ? "text-foreground" : "text-muted-foreground/50"}`}
                    >
                      {active ? (
                        curDir === "asc" ? <RiArrowUpSLine className="size-3.5" /> : <RiArrowDownSLine className="size-3.5" />
                      ) : (
                        <RiArrowUpDownLine className="size-3.5" />
                      )}
                    </button>
                  </span>
                </TableHead>
              );
            })}
            {removeFromSegmentId != null ? <TableHead className="w-10" /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={(colSpanWhenEmpty ?? shownCols.length) + (removeFromSegmentId != null ? 1 : 0)}
                className="h-24 text-center text-muted-foreground"
              >
                {emptyMessage ?? "No customers. Sync your store and recompute analytics."}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => (
              <TableRow key={r.customerKey}>
                {shownCols.map((c) => (
                  <TableCell key={c.key} className={c.tdClass}>
                    {c.cell(r, currency)}
                  </TableCell>
                ))}
                {removeFromSegmentId != null ? (
                  <TableCell className="text-right">
                    <RemoveMemberButton segmentId={removeFromSegmentId} customerKey={r.customerKey} />
                  </TableCell>
                ) : null}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
