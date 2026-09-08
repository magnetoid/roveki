import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { RiCalendarCheckLine } from "@/lib/icons/remix-shim";

export function TaskBadge({ counts }: { counts: { overdue: number; today: number } }) {
  const { overdue, today } = counts;
  if (overdue === 0 && today === 0) return null;
  const title = [overdue ? `${overdue} overdue` : null, today ? `${today} due today` : null].filter(Boolean).join(" · ");
  return (
    <Link href="/dashboard" className="inline-flex items-center gap-1.5" aria-label={`My tasks — ${title}`} title={title}>
      <RiCalendarCheckLine className="size-4 text-muted-foreground" />
      {/* Below sm the two text badges (~150px) would squeeze the page title to
          nothing — collapse to bare counts on a phone, full labels from sm up. */}
      {overdue > 0 ? (
        <Badge className="bg-rose-500/10 text-rose-600 dark:text-rose-400">
          {overdue}
          <span className="hidden sm:inline">&nbsp;overdue</span>
        </Badge>
      ) : null}
      {today > 0 ? (
        <Badge className="hidden bg-amber-500/10 text-amber-600 sm:inline-flex dark:text-amber-400">{today} today</Badge>
      ) : null}
    </Link>
  );
}
