"use client";

import { useId, useState, useSyncExternalStore, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDaysIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/format";

function toISO(d?: Date): string | undefined {
  if (!d) return undefined;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function parse(s: string | null | undefined): Date | undefined {
  if (!s) return undefined;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}
const startOfMonth = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);
const endOfMonth = (d = new Date()) => new Date(d.getFullYear(), d.getMonth() + 1, 0);
const startOfQuarter = (d = new Date()) => new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
const startOfYear = (d = new Date()) => new Date(d.getFullYear(), 0, 1);

interface Preset {
  label: string;
  range: () => DateRange;
}

/** Rolling "last N days" — the window ending today (inclusive). */
const DAY_PRESETS: Preset[] = [
  { label: "Today", range: () => ({ from: startOfToday(), to: startOfToday() }) },
  { label: "Yesterday", range: () => ({ from: addDays(startOfToday(), -1), to: addDays(startOfToday(), -1) }) },
  { label: "Last 7 days", range: () => ({ from: addDays(startOfToday(), -6), to: startOfToday() }) },
  { label: "Last 14 days", range: () => ({ from: addDays(startOfToday(), -13), to: startOfToday() }) },
  { label: "Last 30 days", range: () => ({ from: addDays(startOfToday(), -29), to: startOfToday() }) },
  { label: "Last 90 days", range: () => ({ from: addDays(startOfToday(), -89), to: startOfToday() }) },
];

/** Calendar-aligned ranges — this/last month, quarter, year. */
const CAL_PRESETS: Preset[] = [
  { label: "This month", range: () => ({ from: startOfMonth(), to: startOfToday() }) },
  {
    label: "Last month",
    range: () => {
      const s = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
      return { from: s, to: endOfMonth(s) };
    },
  },
  { label: "This quarter", range: () => ({ from: startOfQuarter(), to: startOfToday() }) },
  { label: "Year to date", range: () => ({ from: startOfYear(), to: startOfToday() }) },
  {
    label: "Last year",
    range: () => {
      const y = new Date().getFullYear() - 1;
      return { from: new Date(y, 0, 1), to: new Date(y, 11, 31) };
    },
  },
];

const ALL_PRESETS = [...DAY_PRESETS, ...CAL_PRESETS];

type CompareMode = "prev" | "year";

const COMPARE_OPTIONS: { value: CompareMode | null; label: string }[] = [
  { value: null, label: "None" },
  { value: "prev", label: "Previous period" },
  { value: "year", label: "Same period last year" },
];

/** Two months side by side need the room; below `sm` they'd overflow the popover. */
const WIDE = "(min-width: 640px)";
function subscribeWide(onChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
/** Read through useSyncExternalStore rather than an effect + setState: the value
 * lives outside React, and this keeps it out of the render-then-correct cycle. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true, // server: assume roomy; the panel only renders after a click anyway
  );
}

export function DateRangePicker({
  label = "Date range",
  emptyLabel = "All time",
  withCompare = false,
  allowFuture = false,
}: {
  label?: string;
  /** What the trigger shows when no range is set — i.e. the span the page is
   * actually showing with no date filter (all rows). Defaults to "All time". */
  emptyLabel?: string;
  /** Opt-in: show a "Compare" control that writes a `compare=prev|year` URL
   * param for pages that render period-over-period comparisons. Off by default
   * because the picker is also used as a plain filter (e.g. "Last order"). */
  withCompare?: boolean;
  /** Every current caller filters things that have already happened, so days
   * after today are greyed out. Set true for a picker over future dates. */
  allowFuture?: boolean;
}) {
  const uid = useId();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const wide = useWide();

  const from = parse(params.get("from"));
  const to = parse(params.get("to"));
  const selected: DateRange | undefined = from || to ? { from, to } : undefined;

  /** What's being picked but not yet applied.
   *
   * The calendar reports each click separately, so committing on every one used
   * to navigate twice per custom range — and the first navigation showed an
   * open-ended "from X onwards" result the operator never asked for. The draft
   * absorbs the half-finished state; only a complete range (or an explicit
   * Apply) reaches the URL. */
  const [draft, setDraft] = useState<DateRange | undefined>(selected);

  const compareParam = params.get("compare");
  const compare: CompareMode | null =
    withCompare && (compareParam === "prev" || compareParam === "year") ? compareParam : null;

  function apply(range: DateRange | undefined) {
    const next = new URLSearchParams(params.toString());
    if (range?.from) next.set("from", toISO(range.from)!);
    else next.delete("from");
    if (range?.to) next.set("to", toISO(range.to)!);
    else next.delete("to");
    // A comparison is meaningless without a range — drop it on a full clear.
    if (!range?.from && !range?.to) next.delete("compare");
    next.delete("page");
    next.delete("offset"); // list pages (e.g. /orders) paginate by offset — reset it
    setDraft(range);
    startTransition(() => router.push(`${pathname}?${next.toString()}`));
  }

  function applyCompare(mode: CompareMode | null) {
    const next = new URLSearchParams(params.toString());
    if (mode) next.set("compare", mode);
    else next.delete("compare");
    next.delete("page");
    startTransition(() => router.push(`${pathname}?${next.toString()}`));
  }

  /** Calendar click: hold it. Commit only once both ends are known. */
  function onCalendarSelect(range: DateRange | undefined) {
    setDraft(range);
    if (range?.from && range?.to) {
      apply(range);
      setOpen(false);
    }
  }

  /** Typed date — the fastest way to reach a specific day that isn't a preset,
   * and the only way for a keyboard user to get there without paging months. */
  function setEnd(which: "from" | "to", value: string) {
    const d = parse(value);
    setDraft((prev) => ({ ...prev, [which]: d }) as DateRange);
  }

  // Which preset (if any) matches the current selection — for the active highlight
  // and the trigger label ("Last 7 days" reads better than two dates).
  const fromISO = params.get("from");
  const toParam = params.get("to");
  const activePreset = ALL_PRESETS.find((p) => {
    const r = p.range();
    return toISO(r.from) === fromISO && toISO(r.to) === toParam;
  });

  // Always surface the span the page is currently showing: a matched preset, the
  // literal range, or the empty-state span ("All time") — prefixed by the field
  // label so it reads e.g. "Last order: Last 30 days" / "Order date: All time".
  const spanText = activePreset
    ? activePreset.label
    : from || to
      ? `${from ? formatDate(from) : "…"} – ${to ? formatDate(to) : "…"}`
      : emptyLabel;
  const baseText = `${label}: ${spanText}`;
  const text = compare ? `${baseText} · vs ${compare === "prev" ? "previous" : "last year"}` : baseText;

  const hasRange = Boolean(from || to);
  const draftDiffers = toISO(draft?.from) !== (fromISO ?? undefined) || toISO(draft?.to) !== (toParam ?? undefined);

  return (
    <div className="flex items-center gap-1">
      <Popover
        open={open}
        onOpenChange={(next: boolean) => {
          // Re-sync the draft from the URL on open, so a range abandoned last
          // time doesn't reappear as if it were live.
          if (next) setDraft(selected);
          setOpen(next);
        }}
      >
        <PopoverTrigger
          render={
            <Button variant="outline" size="sm" className={hasRange ? "border-primary/40 text-foreground" : ""} />
          }
        >
          {pending ? (
            <LoaderCircleIcon className="animate-spin text-muted-foreground" />
          ) : (
            <CalendarDaysIcon className={hasRange ? "text-primary" : ""} />
          )}
          <span className="max-w-[15rem] truncate">{text}</span>
        </PopoverTrigger>
        <PopoverContent className="w-auto overflow-hidden p-0" align="start">
          <div className="flex flex-col sm:flex-row">
            <div className="flex max-h-[22rem] shrink-0 flex-col gap-1 overflow-y-auto bg-muted/30 p-2 sm:w-48 sm:border-r">
              {(
                [
                  ["Recent", DAY_PRESETS],
                  ["Calendar", CAL_PRESETS],
                ] as const
              ).map(([heading, presets]) => (
                <div key={heading} className="flex flex-col">
                  <span className="px-2 pb-1 pt-0.5 text-2xs font-semibold text-muted-foreground">
                    {heading}
                  </span>
                  <div className="flex gap-1 overflow-x-auto sm:flex-col sm:overflow-visible">
                    {presets.map((p) => {
                      const isActive = activePreset?.label === p.label;
                      return (
                        <Button
                          key={p.label}
                          variant={isActive ? "secondary" : "ghost"}
                          size="sm"
                          className={`shrink-0 justify-start whitespace-nowrap font-normal ${isActive ? "font-medium" : ""}`}
                          onClick={() => {
                            apply(p.range());
                            setOpen(false);
                          }}
                        >
                          {p.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {withCompare ? (
                <div className="flex flex-col border-t pt-1">
                  <span className="px-2 pb-1 pt-0.5 text-2xs font-semibold text-muted-foreground">
                    Compare
                  </span>
                  <div className="flex gap-1 overflow-x-auto sm:flex-col sm:overflow-visible">
                    {COMPARE_OPTIONS.map((o) => {
                      const isActive = compare === o.value;
                      return (
                        <Button
                          key={o.label}
                          variant={isActive ? "secondary" : "ghost"}
                          size="sm"
                          className={`shrink-0 justify-start whitespace-nowrap font-normal ${isActive ? "font-medium" : ""}`}
                          onClick={() => applyCompare(o.value)}
                        >
                          {o.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {/* "No filter" is a real choice, and what it MEANS is page-specific
                  — on the dashboard an unfiltered view is the last 90 days, not
                  all time. Labelling it with the page's own empty-state wording
                  is the honest version; it also replaces the old "All time"
                  preset, which pinned a hardcoded 2015 start date into the URL
                  and would have hidden anything older. */}
              {hasRange ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1 shrink-0 justify-start whitespace-nowrap border-t font-normal text-muted-foreground"
                  onClick={() => {
                    apply(undefined);
                    setOpen(false);
                  }}
                >
                  <XIcon className="size-3.5" /> {emptyLabel}
                </Button>
              ) : null}
            </div>
            <div className="flex flex-col">
              <div className="p-1">
                <Calendar
                  mode="range"
                  numberOfMonths={wide ? 2 : 1}
                  selected={draft}
                  onSelect={onCalendarSelect}
                  defaultMonth={draft?.from ?? new Date()}
                  disabled={allowFuture ? undefined : { after: startOfToday() }}
                  autoFocus
                />
              </div>
              <div className="flex flex-wrap items-end justify-between gap-2 border-t p-2">
                <div className="flex items-end gap-2">
                  <div className="grid gap-0.5">
                    <Label htmlFor={`${uid}-from`} className="text-2xs font-semibold text-muted-foreground">
                      From
                    </Label>
                    <Input
                      id={`${uid}-from`}
                      type="date"
                      className="h-8.5 w-auto text-sm text-foreground"
                      value={toISO(draft?.from) ?? ""}
                      max={allowFuture ? undefined : toISO(startOfToday())}
                      onChange={(e) => setEnd("from", e.target.value)}
                    />
                  </div>
                  <div className="grid gap-0.5">
                    <Label htmlFor={`${uid}-to`} className="text-2xs font-semibold text-muted-foreground">
                      To
                    </Label>
                    <Input
                      id={`${uid}-to`}
                      type="date"
                      className="h-8.5 w-auto text-sm text-foreground"
                      value={toISO(draft?.to) ?? ""}
                      max={allowFuture ? undefined : toISO(startOfToday())}
                      onChange={(e) => setEnd("to", e.target.value)}
                    />
                  </div>
                </div>
                {/* A complete range applies itself on the second click; this is
                    for an open-ended one ("from March onwards") and for typed
                    dates, which have no second click to commit on. */}
                <Button
                  size="sm"
                  disabled={!draftDiffers || pending}
                  onClick={() => {
                    apply(draft);
                    setOpen(false);
                  }}
                >
                  Apply
                </Button>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {hasRange ? (
        <Button variant="ghost" size="icon-sm" onClick={() => apply(undefined)} aria-label="Clear dates">
          <XIcon />
        </Button>
      ) : null}
    </div>
  );
}
