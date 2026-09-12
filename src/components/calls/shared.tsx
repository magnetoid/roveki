import { cn } from "@/lib/utils";
import { appLocale } from "@/lib/format";

/** "3m 12s" from seconds. */
export function formatDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "0s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}

/** en-GB date+time — tolerant of the Date→string round-trip through JSON. */
export function formatCallDate(d: Date | string | null): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(appLocale(), {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const LIVE = "animate-pulse border-blue-300/60 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300";
const BAD = "border-red-300/60 bg-red-50 text-red-700/80 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300/80";
const PLAIN = "border-border text-muted-foreground";

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  initiated: { label: "Starting…", cls: LIVE },
  ringing: { label: "Ringing…", cls: LIVE },
  "in-progress": { label: "In progress", cls: LIVE },
  completed: { label: "Completed", cls: PLAIN },
  busy: { label: "Busy", cls: BAD },
  "no-answer": { label: "No answer", cls: BAD },
  failed: { label: "Failed", cls: BAD },
  canceled: { label: "Canceled", cls: BAD },
};

export function CallStatusBadge({ status }: { status: string }) {
  const s = STATUS_STYLES[status] ?? { label: status, cls: PLAIN };
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs", s.cls)}>
      {s.label}
    </span>
  );
}
