/**
 * Chips, dots and tabs — the small tonal markers of the Briefing language.
 *
 * Everything here is a server component. `ChipRow` and `TabBar` navigate with
 * `<Link>` rather than client state on purpose: a filter you cannot link to is
 * a filter you cannot share, bookmark or return to, and the whole point of the
 * saved-view row is that landing on it IS the answer.
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import { TONE_DOT, TONE_TEXT, TONE_TINT, type Tone } from "./tone";

/* -------------------------------------------------------------------- dot --- */

/**
 * The status dot. Extracted so DataHealth, QueueCard, the chip row and every
 * table cell that needs one draw the same six pixels from the same map.
 */
export function StatusDot({ tone, className }: { tone: Tone; className?: string }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone], className)} aria-hidden />;
}

/* ------------------------------------------------------------------- chip --- */

/**
 * A static tonal pill: a badge that sits INSIDE a table row without
 * outgrowing it. `ui/badge` is control-sized (h-6, rounded-4xl) and its
 * variants are semantic-UI tones, not the data tones this language uses.
 *
 * `why` becomes the title attribute — a tonal marker that cannot explain itself
 * is decoration, and ADR 0011 asks every widget to say what it means.
 */
export function Chip({
  tone = "neutral",
  dot,
  count,
  why,
  className,
  children,
}: {
  tone?: Tone;
  /** Show a leading status dot in the same tone. */
  dot?: boolean;
  /** Trailing count, dimmed — "Overdue 168". */
  count?: number | string | null;
  /** Hover explanation. */
  why?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={why}
      className={cn(
        "inline-flex items-center gap-[6px] rounded-full border px-2.5 py-[3px] text-xs font-medium",
        TONE_TINT[tone],
        TONE_TEXT[tone],
        className,
      )}
    >
      {dot ? <StatusDot tone={tone} /> : null}
      {children}
      {count != null ? <span className="tabular-nums opacity-60">{count}</span> : null}
    </span>
  );
}

/* --------------------------------------------------------------- chip row --- */

/**
 * The filter-chip appearance, as a class string.
 *
 * `ChipRow` renders links, because a filter you cannot link to is a filter you
 * cannot share, bookmark or return to. Two places genuinely cannot be links —
 * the error log and the prospect list filter client state that never reaches
 * the URL — and each was carrying its own copy of the pill, same shape, three
 * different active colours. So the LOOK lives here and they call it, rather
 * than ChipRow being the only way to get it.
 */
export function chipClass(active: boolean, tone: Tone = "neutral"): string {
  return cn(
    "inline-flex h-8.5 items-center gap-[7px] rounded-full border px-3.5 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    active
      ? "border-heading bg-heading text-background"
      : cn(tone === "neutral" ? "border-input bg-card hover:bg-accent" : TONE_TINT[tone], "text-foreground"),
  );
}

/** The dimmed tabular count that trails a chip's label. */
export function ChipCount({ value, active }: { value: number | string; active?: boolean }) {
  return (
    <span className={cn("tabular-nums", active ? "opacity-60" : "text-muted-foreground")}>
      {typeof value === "number" ? value.toLocaleString() : value}
    </span>
  );
}

export interface ChipLink {
  key: string;
  label: string;
  href: string;
  /** Live count beside the label. `null` means "deliberately not counted". */
  count?: number | null;
  tone?: Tone;
  active?: boolean;
}

export interface ChipGroup {
  /** Optional small-caps label before the group, e.g. "Needs attention". */
  label?: string;
  chips: ChipLink[];
  /** Shown in place of the group when it has no chips. */
  emptyLabel?: string;
}

/**
 * A row of saved-view / filter links, optionally split into tonal groups so the
 * two that need attention stop hiding in a row of nine equal pills.
 *
 * A chip whose count is 0 still renders and still links — landing on its empty
 * state is itself an answer ("nothing is overdue"), which a hidden chip cannot
 * give you.
 */
export function ChipRow({
  groups,
  trailing,
  className,
}: {
  groups: ChipGroup[];
  /** Right-hand slot — "+ Save current filters", an export button. */
  trailing?: React.ReactNode;
  className?: string;
}) {
  const shown = groups.filter((g) => g.chips.length > 0 || g.emptyLabel);
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", className)}>
      {shown.map((g, gi) => (
        <div key={g.label ?? gi} className="flex flex-wrap items-center gap-[6px]">
          {g.label ? (
            <span className="text-xs font-semibold text-muted-foreground">{g.label}</span>
          ) : null}
          {g.chips.length === 0 ? (
            <span className="text-sm text-muted-foreground">{g.emptyLabel}</span>
          ) : (
            g.chips.map((c) => {
              const tone = c.tone ?? "neutral";
              return (
                <Link
                  key={c.key}
                  href={c.href}
                  aria-current={c.active ? "page" : undefined}
                  className={chipClass(Boolean(c.active), tone)}
                >
                  {tone !== "neutral" && !c.active ? <StatusDot tone={tone} /> : null}
                  {c.label}
                  {c.count != null ? <ChipCount value={c.count} active={c.active} /> : null}
                </Link>
              );
            })
          )}
        </div>
      ))}
      {trailing ? <div className="ml-auto flex items-center gap-2">{trailing}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- tab bar --- */

/**
 * Link-based tabs. `ui/tabs` is a client component; wrapping a 360 view in it
 * would push a client boundary around the whole page and make every tab
 * un-linkable, when the reason to have tabs here is that each one fetches only
 * its own data on the server.
 */
export function TabBar({
  tabs,
  active,
  className,
}: {
  tabs: { key: string; label: string; href: string; count?: number | null }[];
  active: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-1 border-b", className)} role="tablist">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            role="tab"
            aria-selected={on}
            className={cn(
              "-mb-px border-b-2 pb-2 pt-1 text-sm font-medium transition-colors",
              on
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count != null ? <span className="ml-1.5 tabular-nums opacity-60">{t.count.toLocaleString()}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}
