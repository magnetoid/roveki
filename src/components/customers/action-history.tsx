"use client";

import { useMemo, useState } from "react";
import {
  RiCalendarEventLine,
  RiChat1Line,
  RiCheckboxCircleLine,
  RiCursorLine,
  RiErrorWarningLine,
  RiGiftLine,
  RiListCheck2,
  RiNotification3Line,
  RiShakeHandsLine,
  RiShoppingBagLine,
  RiStickyNoteLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ActionEvent, ActionKind } from "@/lib/crm/action-history";

const STYLE: Record<ActionKind, { icon: RemixiconComponentType; ring: string; fg: string }> = {
  order: { icon: RiShoppingBagLine, ring: "bg-blue-100 dark:bg-blue-500/15", fg: "text-blue-600 dark:text-blue-400" },
  issue: { icon: RiErrorWarningLine, ring: "bg-rose-100 dark:bg-rose-500/15", fg: "text-rose-600 dark:text-rose-400" },
  complaint: { icon: RiErrorWarningLine, ring: "bg-orange-100 dark:bg-orange-500/15", fg: "text-orange-600 dark:text-orange-400" },
  note: { icon: RiStickyNoteLine, ring: "bg-amber-100 dark:bg-amber-500/15", fg: "text-amber-600 dark:text-amber-400" },
  task: { icon: RiListCheck2, ring: "bg-violet-100 dark:bg-violet-500/15", fg: "text-violet-600 dark:text-violet-400" },
  task_done: { icon: RiCheckboxCircleLine, ring: "bg-emerald-100 dark:bg-emerald-500/15", fg: "text-emerald-600 dark:text-emerald-400" },
  meeting: { icon: RiCalendarEventLine, ring: "bg-indigo-100 dark:bg-indigo-500/15", fg: "text-indigo-600 dark:text-indigo-400" },
  sample: { icon: RiGiftLine, ring: "bg-pink-100 dark:bg-pink-500/15", fg: "text-pink-600 dark:text-pink-400" },
  message: { icon: RiChat1Line, ring: "bg-sky-100 dark:bg-sky-500/15", fg: "text-sky-600 dark:text-sky-400" },
  message_in: { icon: RiChat1Line, ring: "bg-teal-100 dark:bg-teal-500/15", fg: "text-teal-600 dark:text-teal-400" },
  deal: { icon: RiShakeHandsLine, ring: "bg-indigo-100 dark:bg-indigo-500/15", fg: "text-indigo-600 dark:text-indigo-400" },
  web: { icon: RiCursorLine, ring: "bg-cyan-100 dark:bg-cyan-500/15", fg: "text-cyan-600 dark:text-cyan-400" },
  push: { icon: RiNotification3Line, ring: "bg-fuchsia-100 dark:bg-fuchsia-500/15", fg: "text-fuchsia-600 dark:text-fuchsia-400" },
};

// Filter categories → the underlying event kinds they include.
const CATEGORIES: { key: string; label: string; kinds: ActionKind[] }[] = [
  { key: "all", label: "All", kinds: [] },
  { key: "note", label: "Notes", kinds: ["note"] },
  { key: "task", label: "Tasks", kinds: ["task", "task_done", "meeting", "sample"] },
  { key: "message", label: "Messages", kinds: ["message", "message_in"] },
  { key: "order", label: "Orders", kinds: ["order"] },
  { key: "issue", label: "Issues", kinds: ["issue"] },
  { key: "complaint", label: "Complaints", kinds: ["complaint"] },
  { key: "deal", label: "Deals", kinds: ["deal"] },
  { key: "web", label: "Web", kinds: ["web"] },
  { key: "push", label: "Push", kinds: ["push"] },
];

const RANGES: { key: string; label: string; days: number | null }[] = [
  { key: "all", label: "All time", days: null },
  { key: "30", label: "30 days", days: 30 },
  { key: "90", label: "90 days", days: 90 },
];

const PAGE = 40;

export function ActionHistory({ events, actors }: { events: ActionEvent[]; actors: string[] }) {
  const [cat, setCat] = useState("all");
  const [actor, setActor] = useState("all");
  const [range, setRange] = useState("all");
  // Captured when the user picks a range — render stays pure (no Date.now()).
  const [rangeNow, setRangeNow] = useState(0);
  const [limit, setLimit] = useState(PAGE);

  const filtered = useMemo(() => {
    const kinds = new Set(CATEGORIES.find((c) => c.key === cat)?.kinds ?? []);
    const rangeDays = RANGES.find((r) => r.key === range)?.days ?? null;
    const cutoff = rangeDays && rangeNow ? rangeNow - rangeDays * 86_400_000 : null;
    return events.filter((e) => {
      if (kinds.size && !kinds.has(e.kind)) return false;
      if (actor !== "all" && e.actor !== actor) return false;
      if (cutoff && new Date(e.ts).getTime() < cutoff) return false;
      return true;
    });
  }, [events, cat, actor, range, rangeNow]);

  const shown = filtered.slice(0, limit);

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              onClick={() => {
                setCat(c.key);
                setLimit(PAGE);
              }}
              className={cn(
                "rounded-md border px-2 py-0.5 text-xs transition-all duration-200 hover:-translate-y-px",
                cat === c.key ? "border-primary bg-primary/5 font-medium" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {actors.length > 0 ? (
            <select
              value={actor}
              onChange={(e) => {
                setActor(e.target.value);
                setLimit(PAGE);
              }}
              className="h-7 rounded-md border bg-background px-2 text-xs"
              aria-label="Filter by person"
            >
              <option value="all">Anyone</option>
              {actors.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          ) : null}
          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setRangeNow(Date.now());
              setLimit(PAGE);
            }}
            className="h-7 rounded-md border bg-background px-2 text-xs"
            aria-label="Filter by date"
          >
            {RANGES.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity matches these filters.</p>
      ) : (
        <ol className="relative space-y-4 border-l pl-6">
          {shown.map((e) => {
            const s = STYLE[e.kind];
            const Icon = s.icon;
            return (
              <li key={e.id} className="relative animate-fade">
                <span className={`absolute -left-[31px] flex size-6 items-center justify-center rounded-full ${s.ring}`}>
                  <Icon className={`size-3.5 ${s.fg}`} />
                </span>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium">{e.title}</span>
                  <span suppressHydrationWarning className="text-xs text-muted-foreground">{formatRelative(new Date(e.ts))}</span>
                  {e.actor ? <span className="text-xs text-muted-foreground">· {e.actor}</span> : null}
                </div>
                {e.detail ? <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{e.detail}</p> : null}
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex items-center justify-between pl-6 text-xs text-muted-foreground">
        <span>
          {filtered.length === events.length
            ? `${events.length} events`
            : `${filtered.length} of ${events.length} events`}
        </span>
        {shown.length < filtered.length ? (
          <button onClick={() => setLimit((n) => n + PAGE)} className="font-medium text-primary hover:underline">
            Show more
          </button>
        ) : null}
      </div>
    </div>
  );
}
