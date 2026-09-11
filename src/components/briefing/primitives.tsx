/**
 * The Briefing language — the shared primitives behind the redesigned
 * dashboard, analytics and orders pages.
 *
 * The rule the design encodes: a page opens with an ANSWER, not a chart, and
 * every number carries the comparison that makes it mean something. These
 * primitives exist so that rule is expressed once instead of being re-typed
 * (and drifting) on each page.
 *
 * This module holds the text, stat and panel forms. Its siblings hold the rest,
 * split by shape rather than by page so a screen picks what it needs:
 *   ./tone     — the five-tone colour vocabulary every module shares
 *   ./chips    — StatusDot, Chip, ChipRow, TabBar
 *   ./bars     — MicroBar, BarRows, SplitBar, ColumnBars, FlowBars
 *   ./rows     — FactRows, DotList, PersonRow, MiniTable
 *   ./notices  — AnswerLine, SectionFinding, Notice, ActionBrief, RailCard
 *
 * All server components — nothing here holds state, so a page can render the
 * whole briefing without shipping a client bundle. The one moving part, the
 * sparkline, is a plain inline <svg> polyline rather than a charting library:
 * at 20×56px a Recharts ResponsiveContainer costs a client boundary and a
 * layout pass to draw eleven line segments.
 *
 * DraftCard is the first primitive here that a "use client" component imports
 * (the approvals queue's buttons all POST, so its cards live inside a client
 * boundary). That is fine precisely because nothing in this file uses a hook —
 * but it is the constraint to keep in mind before adding one to DraftCard.
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import { StatusDot } from "./chips";
import { TONE_TEXT, TONE_TINT, type Tone } from "./tone";

/* ---------------------------------------------------------------- text --- */

/** Small-caps section marker: "Where the store stands · 8 May – 6 Aug". */
export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("text-[11.5px] font-black uppercase tracking-[0.08em] text-muted-foreground", className)}>
      {children}
    </div>
  );
}

/** A signed percentage, coloured by direction. `null` renders an em dash so the
 *  row keeps its shape when there is no prior period to compare against. */
export function Delta({ pct, className }: { pct: number | null; className?: string }) {
  if (pct == null) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const up = pct >= 0;
  return (
    <span className={cn("font-black", up ? "text-delta-up" : "text-delta-down", className)}>
      {up ? "+" : "−"}
      {Math.abs(pct)}%
    </span>
  );
}

/**
 * The headline answer. `lead` is the sentence, with the delta already embedded
 * by the caller so the wording can vary ("up 12.4%", "flat", "down 3%") without
 * this component knowing the grammar. `support` is the because-clause.
 */
export function Answer({
  eyebrow,
  lead,
  support,
}: {
  eyebrow: React.ReactNode;
  lead: React.ReactNode;
  support?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 flex-1">
      <Eyebrow>{eyebrow}</Eyebrow>
      <p className="mt-[9px] text-[23px] font-bold leading-[1.35] tracking-[-0.01em] text-foreground">{lead}</p>
      {support ? (
        <p className="mt-[10px] text-[13.5px] leading-[1.6] text-muted-foreground">{support}</p>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------- data freshness --- */

export interface HealthRow {
  label: string;
  /** Human-readable age, e.g. "4 min ago". */
  age: string;
  /** ok = fresh, warn = getting stale, stale = past its window. */
  state: "ok" | "warn" | "stale";
}

/** The freshness states are the tone vocabulary under a domain name. */
const HEALTH_TONE: Record<HealthRow["state"], Tone> = { ok: "ok", warn: "warn", stale: "risk" };

/**
 * The freshness rail. It sits beside the answer because the first question a
 * reader has about a headline number is whether it is current.
 */
export function DataHealth({ rows, note }: { rows: HealthRow[]; note?: string }) {
  return (
    <div className="flex w-full flex-col gap-3 sm:w-[300px] sm:shrink-0">
      <Eyebrow>Data health</Eyebrow>
      <div className="flex flex-col gap-[9px]">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 text-[12.5px]">
            <span className="text-label">{r.label}</span>
            <span className="inline-flex items-center gap-1.5 tabular-nums text-muted-foreground">
              <StatusDot tone={HEALTH_TONE[r.state]} />
              {r.age}
            </span>
          </div>
        ))}
      </div>
      {note ? (
        <div className="rounded-[7px] border px-3 py-2.5 text-[12px] leading-[1.5] text-muted-foreground">{note}</div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- attention queue --- */

export interface QueueAction {
  label: string;
  href: string;
  /** The first action on a card is the primary one; the rest are outlined. */
  primary?: boolean;
}

/** The queue's three kinds, in the shared tone vocabulary. */
const QUEUE_TONE: Record<"risk" | "due" | "task", Tone> = { risk: "risk", due: "warn", task: "info" };

/**
 * One card in "Needs you today". The big number is the count; `stake` is what
 * that count is worth, which is what the section is ranked by — a queue of 7
 * accounts worth £31k outranks 23 worth £12k.
 */
export function QueueCard({
  tone,
  title,
  stake,
  count,
  countSuffix,
  headline,
  detail,
  actions,
}: {
  tone: "risk" | "due" | "task";
  title: string;
  stake: string;
  count: React.ReactNode;
  countSuffix?: string;
  headline: string;
  detail: string;
  actions: QueueAction[];
}) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-[7px] text-[13px] font-bold text-foreground">
          <StatusDot tone={QUEUE_TONE[tone]} className="size-[7px]" />
          {title}
        </span>
        <span className="text-[12.5px] font-bold tabular-nums text-label">{stake}</span>
      </div>
      <div>
        <div className="text-[30px] font-black leading-none tracking-[-0.02em] tabular-nums text-foreground">
          {count}
          {countSuffix ? <span className="ml-1.5 text-[16px] font-bold text-delta-down">{countSuffix}</span> : null}
        </div>
        <div className="mt-1.5 text-[13.5px] font-bold text-foreground">{headline}</div>
        <div className="mt-[3px] text-[12.5px] leading-[1.5] text-muted-foreground">{detail}</div>
      </div>
      <div className="mt-auto flex flex-wrap gap-[7px] pt-1">
        {actions.map((a) => (
          <Link
            key={a.label}
            href={a.href}
            className={cn(
              "rounded-[7px] px-3 py-1.5 text-[12.5px] font-bold transition-colors",
              a.primary
                ? "bg-foreground text-background hover:bg-foreground/85"
                : "border text-foreground hover:bg-accent",
            )}
          >
            {a.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- draft card --- */

/**
 * A drafted item awaiting a human verdict: a tinted header strip saying where it
 * came from, who it is for and what will happen to it, then the draft itself,
 * then the actions with the reviewer's context beside them.
 *
 * Not a Panel and not a QueueCard, though both were tried. Panel has a title and
 * caption but no divider strip, no right-hand status slot and no action row, so
 * composing this from it means overriding most of it. QueueCard is a
 * count-and-stake tile — its big number and stake line describe a queue, not one
 * item in it.
 *
 * The header strip carries the whole "what is this" question in one line, which
 * is what lets a queue go ungrouped: every card is readable without a section
 * header above it. `status` is one phrase rather than a pill because there is
 * only ever one thing to say — the reason it will not send, or how long it has
 * waited — and a pill would imply a set of states a reader has to learn. It is
 * optional for the same honesty reason: a mount that has not measured the state
 * leaves the slot empty rather than printing a default that reads as measured.
 */
export function DraftCard({
  source,
  channelPhrase,
  recipientLabel,
  recipientHref,
  status,
  statusTone,
  children,
  meta,
  actions,
}: {
  /** The flow that drafted this. Omitted where the surrounding page IS the flow. */
  source?: string;
  /** e.g. "email" — the channel it will leave on, stated as prose not a badge. */
  channelPhrase: string;
  recipientLabel: string;
  recipientHref: string;
  /** Omitted, not faked, where the caller has not measured one — an empty slot
   *  says less than a status the mount cannot actually stand behind. */
  status?: string;
  statusTone?: Tone;
  children: React.ReactNode;
  /** Right-aligned context beside the actions: what the reviewer should know. */
  meta?: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <article className="overflow-hidden rounded-[10px] border bg-card">
      <div className={cn("flex items-center justify-between gap-2.5 border-b px-4 py-2.5 text-[12px]", TONE_TINT.neutral)}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          {source ? <span className="font-black text-foreground">{source}</span> : null}
          <span className="text-muted-foreground">
            {source ? "\u2192 " : ""}
            {channelPhrase} to
          </span>
          <Link href={recipientHref} className="truncate font-bold text-foreground hover:underline">
            {recipientLabel}
          </Link>
        </div>
        {status ? (
          <span
            className={cn(
              "shrink-0 whitespace-nowrap",
              statusTone && statusTone !== "neutral" ? cn("font-bold", TONE_TEXT[statusTone]) : TONE_TEXT.neutral,
            )}
          >
            {status}
          </span>
        ) : null}
      </div>
      <div className="px-4 py-3.5">
        {children}
        <div className="mt-[11px] flex flex-wrap items-center gap-[7px]">
          {actions}
          {meta ? <div className="ml-auto text-[11.5px] text-muted-foreground">{meta}</div> : null}
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ stats --- */

/** Inline sparkline. Normalised to its own min/max, so it shows SHAPE, not
 *  level — the level is the number printed next to it. */
function Spark({ points }: { points: number[] }) {
  if (points.length < 2) return <div className="h-7 w-14" aria-hidden />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points
    .map((y, i) => `${(i / (points.length - 1)) * 56},${28 - ((y - min) / span) * 24 - 2}`)
    .join(" ");
  return (
    <svg viewBox="0 0 56 28" className="h-7 w-14 shrink-0 overflow-visible" aria-hidden>
      <polyline points={d} fill="none" stroke="var(--chart-1)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface Stat {
  key: string;
  label: string;
  /** Already formatted — currency and number formatting are the caller's. */
  value: string;
  /**
   * The comparison. All three are OPTIONAL because not every number has a
   * prior period: "Locks held: None" has no percentage, no basis and no
   * series, and forcing `pct: null, priorLabel: "", spark: []` on such a cell
   * would be lying about its shape rather than describing it.
   */
  pct?: number | null;
  /** "vs £170,100" — the comparison spelled out rather than implied. */
  priorLabel?: string;
  spark?: number[];
  /** Explainer beneath the value, where there is no comparison to show. */
  sub?: React.ReactNode;
  /** Status dot beside the label, for a cell that is itself a state. */
  dot?: Tone;
  href?: string;
}

/**
 * The KPI strip: one bordered row divided into cells rather than a grid of
 * separate cards. The shared border is the point — these numbers describe one
 * period, so they read as a single object.
 */
export function StatStrip({ stats, cols = 4 }: { stats: Stat[]; cols?: 3 | 4 | 6 }) {
  const wide = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 6: "lg:grid-cols-6" }[cols];
  return (
    <div className={cn("grid grid-cols-1 overflow-hidden rounded-[10px] border bg-card sm:grid-cols-2", wide)}>
      {stats.map((s, i) => {
        const hasComparison = s.pct !== undefined || s.priorLabel !== undefined;
        const cell = (
          <>
            <div className="flex items-center gap-1.5">
              {s.dot ? <StatusDot tone={s.dot} /> : null}
              <div className="text-[12.5px] font-bold text-label">{s.label}</div>
            </div>
            <div className="mt-1.5 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[26px] font-black leading-none tracking-[-0.02em] tabular-nums text-foreground">
                  {s.value}
                </div>
                {hasComparison ? (
                  <div className="mt-1.5 text-[12.5px] text-muted-foreground">
                    <Delta pct={s.pct ?? null} /> <span className="tabular-nums">{s.priorLabel}</span>
                  </div>
                ) : s.sub ? (
                  <div className="mt-1.5 text-[12px] leading-[1.45] text-muted-foreground">{s.sub}</div>
                ) : null}
              </div>
              {s.spark && s.spark.length > 0 ? <Spark points={s.spark} /> : null}
            </div>
          </>
        );
        const cls = cn(
          "px-[18px] py-4",
          // Dividers only between cells, and only along the axis the current
          // breakpoint actually stacks on.
          i > 0 && "border-t sm:border-t-0",
          i % 2 === 1 && "sm:border-l",
          "lg:border-t-0",
          i > 0 && "lg:border-l",
          // At 6-up the second row needs its top border back, which the blanket
          // lg:border-t-0 above removed.
          cols === 6 && i >= 6 && "lg:border-t",
        );
        return s.href ? (
          <Link key={s.key} href={s.href} className={cn(cls, "transition-colors hover:bg-accent/40")}>
            {cell}
          </Link>
        ) : (
          <div key={s.key} className={cls}>
            {cell}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Counts with no comparison: an admin census, a health readout. Denser than
 * StatStrip because none of these cells carries a delta or a series, and a
 * sparkline-shaped gap beside each one would only advertise what is missing.
 */
export function CountStrip({
  cells,
  cols = 4,
}: {
  cells: { key: string; label: string; value: React.ReactNode; hint?: string; tone?: Tone; href?: string }[];
  cols?: 3 | 4 | 5 | 6;
}) {
  const wide = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" }[cols];
  return (
    <div className={cn("grid grid-cols-2 overflow-hidden rounded-[10px] border bg-card sm:grid-cols-3", wide)}>
      {cells.map((c) => {
        const body = (
          <>
            <div className="flex items-center gap-1.5">
              {c.tone ? <StatusDot tone={c.tone} /> : null}
              <span className="truncate text-[11.5px] font-bold text-label">{c.label}</span>
            </div>
            <div
              className={cn(
                "mt-1 text-[21px] font-black leading-none tracking-[-0.02em] tabular-nums",
                c.tone ? TONE_TEXT[c.tone] : "text-foreground",
              )}
            >
              {c.value}
            </div>
            {c.hint ? (
              <div className="mt-[5px] text-[11.5px] leading-[1.4] text-muted-foreground">{c.hint}</div>
            ) : null}
          </>
        );
        const cls = "border-b border-l px-[15px] py-3.5 first:border-l-0 sm:[&:nth-child(3n+1)]:border-l-0";
        return c.href ? (
          <Link key={c.key} href={c.href} className={cn(cls, "transition-colors hover:bg-accent/40")}>
            {body}
          </Link>
        ) : (
          <div key={c.key} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A labelled band of cells: a row gutter naming what the cells are ABOUT, then
 * the cells. A campaign report's "Delivery" and "Engagement" rows are this —
 * they have no prior period, so StatStrip's comparison machinery is dead weight.
 */
export function MetricRow({
  label,
  cells,
  className,
}: {
  label: string;
  cells: { key: string; label: string; value: React.ReactNode; note?: React.ReactNode; tone?: Tone; href?: string }[];
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:flex-row sm:items-center", className)}>
      <div className="w-full shrink-0 text-[11.5px] font-black uppercase tracking-[0.07em] text-muted-foreground sm:w-[104px]">
        {label}
      </div>
      <div className="flex flex-1 flex-wrap gap-x-7 gap-y-3">
        {cells.map((c) => {
          const body = (
            <>
              <div className="text-[11.5px] font-bold text-label">{c.label}</div>
              <div
                className={cn(
                  "mt-[3px] text-[19px] font-black leading-none tabular-nums",
                  c.tone ? TONE_TEXT[c.tone] : "text-foreground",
                )}
              >
                {c.value}
              </div>
              {c.note ? <div className="mt-[3px] text-[11.5px] text-muted-foreground">{c.note}</div> : null}
            </>
          );
          return c.href ? (
            <Link key={c.key} href={c.href} className="min-w-0 hover:opacity-80">
              {body}
            </Link>
          ) : (
            <div key={c.key} className="min-w-0">
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The same idea as StatStrip at toolbar size: a 12px inline run of figures that
 * fits inside a 44px bar. Each still carries its meaning in the label beside it.
 */
export function StatInline({
  items,
  className,
}: {
  items: { key: string; value: string; label: string; title?: string; href?: string }[];
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {items.map((i) => {
        const body = (
          <>
            <span className="text-[12.5px] font-black tabular-nums text-foreground">{i.value}</span>{" "}
            <span className="text-[12px] text-muted-foreground">{i.label}</span>
          </>
        );
        return i.href ? (
          <Link key={i.key} href={i.href} title={i.title} className="hover:underline">
            {body}
          </Link>
        ) : (
          <span key={i.key} title={i.title}>
            {body}
          </span>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- panels --- */

/**
 * A titled panel. `caption` is not decoration: the design puts a FINDING above
 * every chart, so the reader knows what they are meant to see before they look.
 */
export function Panel({
  title,
  caption,
  action,
  children,
  className,
}: {
  title: string;
  caption?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-[10px] border bg-card p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[14.5px] font-black text-foreground">{title}</h3>
          {caption ? <p className="mt-1 text-[12.5px] leading-[1.5] text-muted-foreground">{caption}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export { BarRows, type BarRow } from "./bars";
