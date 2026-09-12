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
import { RiListCheck2, RiArrowDownSLine, RiArrowUpSLine, RiArrowUpDownLine, RiCheckLine, RiRefreshLine, RiFlowChart, RiFileCopyLine, RiPhoneLine } from "@/lib/icons/remix-shim";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { QuickEditRowButton } from "@/components/customers/quick-edit-contact";
import { LogCallButton } from "@/components/customers/log-call-button";
import { useContactsSelection } from "@/components/customers/contacts-selection";
import { RemoveMemberButton } from "@/components/segments/manual-members";
import { Badge } from "@/components/ui/badge";
import { MetricHint } from "@/components/metric-hint";
import { MicroBar } from "@/components/briefing/bars";
import { StatusDot } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import { cn } from "@/lib/utils";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { formatCurrency, formatNumber, formatDate, formatRelative, toNumber } from "@/lib/format";
import { FREQUENCY_BAND_SHORT, REORDER_LABELS, lifecycleBadgeClass } from "@/lib/ui/labels";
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

/**
 * How a row names itself.
 *
 * On a B2B store the CLINIC is the account — "Aurora Skin Clinic" is what a rep
 * recognises and what every other screen calls it — so the company leads and the
 * person sits beneath it. Each part falls back rather than blanking: a row with
 * no company is titled by its person, then by its email, and last by its key, so
 * there is no such thing as an untitled row.
 *
 * The sub-line never repeats the title, and it says "No contact name" rather
 * than "Unassigned" — on this screen that word means the account has no OWNER,
 * and reusing it for a missing person would make the two unreadable together.
 */
function identity(r: CustomerListRow): { title: string; sub: string | null } {
  const org = r.company?.trim() || null;
  const person = `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || r.contactName?.trim() || null;
  const email = r.email?.trim() || null;
  const title = org || person || email || r.customerKey;
  const bits: string[] = [];
  if (org) bits.push(person ?? "No contact name");
  if (email && email !== title) bits.push(email);
  return { title, sub: bits.join(" · ") || null };
}

function name(r: CustomerListRow): string {
  return identity(r).title;
}

function churnClass(risk: number): string {
  if (risk < 34) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  if (risk < 67) return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-400";
}

/** Reorder timing in the shared tone vocabulary: late is a risk, approaching is
 *  a warning, and on-cycle is simply fine. */
const REORDER_TONE: Record<string, Tone> = {
  overdue: "risk",
  due_soon: "warn",
  on_track: "ok",
  not_due: "neutral",
};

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
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold transition-opacity hover:opacity-80 disabled:opacity-50 ${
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
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold transition-opacity hover:opacity-80 ${dealStageBadgeClass(deal.stage)}`}
    >
      <RiFlowChart className="size-3" />
      {dealStageLabel(deal.stage)}
    </Link>
  );
}

/** Contacts-list "Call" cell: the contact's phone as a click-to-dial link plus a
 * copy button. The Log-call action lives as an icon next to quick-edit in the
 * Customer column (feedback #13).
 *
 * `compact` is the same two affordances at icon size, pinned inside the Contact
 * cell. The full column is now OFF by default (the redesigned list shows eight
 * columns, and a phone number is not one a manager scans) — but click-to-dial is
 * the single most-used control on this page for a rep, so it does not leave the
 * row when the column does. Turning the column back on in Columns restores the
 * readable number. */
function ContactCallCell({ phone, compact = false }: { phone: string | null; compact?: boolean }) {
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

  if (compact) {
    if (!phone) return null;
    return (
      <a
        href={`tel:${phone.replace(/[^\d+]/g, "")}`}
        title={`Call ${phone}`}
        aria-label={`Call ${phone}`}
        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <RiPhoneLine className="size-3.5" />
      </a>
    );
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
  cell: (r: CustomerListRow, currency: string, ctx: CellContext) => ReactNode;
}

/**
 * Facts about the PAGE a cell is being drawn on, for cells that show a share
 * rather than a value. The spend bar is scaled to the biggest spender on the
 * current page, not to the whole book: a page of small accounts should still
 * show its own shape, and scaling to a store-wide maximum would flatten every
 * row on every page after the first into an invisible sliver.
 */
interface CellContext {
  maxSpent: number;
}

/**
 * "21 days overdue" / "due now" / "in 4 days" — the reorder timing as a phrase
 * a reader can act on, rather than a predicted date they have to subtract from
 * today. The dot goes rose only when the account is a FULL cycle late (a
 * 41-day buyer 21 days over is a lapse; 3 days over is noise), amber for any
 * lesser overdue or due-soon, and stays muted otherwise. No prediction means
 * no dot and a hint that says what would earn one.
 */
function ReorderDueCell({ r }: { r: CustomerListRow }) {
  const days = r.daysUntilDue;
  if (days == null || r.reorderConfidence === "none") {
    return (
      <span className="text-muted-foreground" title="Needs at least two paid orders and a steady gap between them.">
        not enough data
      </span>
    );
  }
  const cycle = toNumber(r.medianInterpurchaseDays) ?? 14;
  const tone: Tone = days <= -cycle ? "risk" : days <= 0 || r.reorderStatus === "due_soon" ? "warn" : "neutral";
  const phrase = days < 0 ? `${-days} days overdue` : days === 0 ? "due now" : `in ${days} days`;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <StatusDot tone={tone} />
      <span className={cn(tone !== "neutral" && "font-bold", TONE_TEXT[tone])}>{phrase}</span>
    </span>
  );
}

/** Column registry in fixed display order. Keys mirror CONTACT_COLUMN_KEYS. The
 * "name" column is mandatory and never appears in the picker. */
const COLUMNS: Column[] = [
  {
    key: "name",
    label: "Contact",
    help: METRIC_HELP.customerName,
    cell: (r) => (
      <div className="flex items-center gap-2">
        <Link href={`/contacts/${encodeURIComponent(r.customerKey)}`} className="block min-w-0 flex-1 hover:underline">
          <div className="font-bold">
            {identity(r).title}
            {r.source === "manual" || r.source === "subscriber" ? (
              <Badge
                variant="outline"
                className={`ml-1.5 px-1 py-0 align-middle text-10 font-normal ${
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
    cell: (r) => (r.lifecycleStage ? <Badge className={lifecycleBadgeClass(r.lifecycleStage)}>{r.lifecycleStage}</Badge> : "—"),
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
        <span className={`inline-flex rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums ${churnClass(r.churnRisk)}`}>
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
          <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${callOutcomeClass(r.lastCall.outcome)}`}>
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

const ALL_KEYS = COLUMNS.map((c) => c.key);
// "name" is mandatory — always shown, never in the picker. It carries the
// quick-edit and log-call icons, so the separate "call" column is a preference,
// not a requirement.
const MANDATORY = new Set(["name"]);
const OPTIONAL = COLUMNS.filter((c) => !MANDATORY.has(c.key));
/** What a user sees before they have touched the Columns drawer: the eight the
 * design settled on, in its order. Showing all sixteen "so nothing is hidden"
 * hid everything — a row was too wide to read, and the columns that answer the
 * page's question (is this account due, and what is it worth) sat past the fold.
 * Everything else is one tick away in the drawer. */
const DEFAULT_KEYS = ["name", "lifecycle", "band", "spent", "orders", "recency", "nextOrder"];

/** Sanitize a saved set of keys into a visible-set (always includes mandatory columns). */
function normalize(keys: string[] | undefined): Set<string> {
  if (!keys) return new Set(DEFAULT_KEYS); // no preference yet → the designed set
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
        className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-sm font-bold hover:bg-muted"
      >
        <RiListCheck2 className="size-4 text-muted-foreground" />
        Columns
        <span className="text-xs text-muted-foreground">
          {shownCount}/{OPTIONAL.length}
        </span>
      </button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Columns">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-bold text-muted-foreground">Show columns</span>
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
  // Null on screens that render this table without a selection provider — the
  // segment members list, for one, which has its own per-row remove button and
  // no bulk actions to offer.
  const sel = useContactsSelection();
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

  // Scale for the spend bars. Recomputed per page, which is exactly the scope
  // the bar claims to describe.
  const cellCtx = useMemo<CellContext>(
    () => ({ maxSpent: rows.reduce((m, r) => Math.max(m, toNumber(r.totalSpent) ?? 0), 0) }),
    [rows],
  );

  const pageKeys = useMemo(() => rows.map((r) => r.customerKey), [rows]);
  const allOnPageSelected = sel != null && pageKeys.length > 0 && pageKeys.every((k) => sel.selected.has(k));
  // Extra leading/trailing columns the empty row has to span.
  const extraCols = (sel ? 1 : 0) + (removeFromSegmentId != null ? 1 : 0);

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            {sel ? (
              <TableHead className="w-9">
                <input
                  type="checkbox"
                  className="size-3.5 align-middle accent-foreground"
                  checked={allOnPageSelected}
                  onChange={() => (allOnPageSelected ? sel.clear() : sel.replace(pageKeys))}
                  aria-label={allOnPageSelected ? "Clear selection" : "Select every contact on this page"}
                />
              </TableHead>
            ) : null}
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
                colSpan={(colSpanWhenEmpty ?? shownCols.length) + extraCols}
                className="h-24 text-center text-muted-foreground"
              >
                {emptyMessage ?? "No customers. Sync your store and recompute analytics."}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => (
              <TableRow key={r.customerKey} data-selected={sel?.selected.has(r.customerKey) || undefined}>
                {sel ? (
                  <TableCell className="w-9">
                    <input
                      type="checkbox"
                      className="size-3.5 align-middle accent-foreground"
                      checked={sel.selected.has(r.customerKey)}
                      onChange={() => sel.toggle(r.customerKey)}
                      aria-label={`Select ${identity(r).title}`}
                    />
                  </TableCell>
                ) : null}
                {shownCols.map((c) => (
                  <TableCell key={c.key} className={c.tdClass}>
                    {c.cell(r, currency, cellCtx)}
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
