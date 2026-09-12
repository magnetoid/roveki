import Link from "next/link";
import { Chip, StatusDot } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import { cn } from "@/lib/utils";
import type { WorklistRow, WorkKind } from "@/lib/crm/worklist";

/**
 * The My Day worklist — one ordered column across every source of work.
 *
 * Each row states what it is worth on the right, because that number is why it
 * sits where it does. A row with no defensible figure shows nothing there
 * rather than a dash or a zero: the column means "money that moves if you act",
 * and an empty cell is the honest reading of "we don't know".
 */

/** Each kind keeps one colour wherever it appears, so the eye can group the
 *  list without reading it. */
const KIND_TONE: Record<WorkKind, Tone> = {
  deal: "info",
  reply: "warn",
  reorder: "warn",
  task: "neutral",
};

function money(pence: number): string {
  return (pence / 100).toLocaleString("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0,
  });
}

export function WorklistRows({ rows }: { rows: WorklistRow[] }) {
  return (
    <div className="flex flex-col divide-y divide-border/60 rounded-[7px] border bg-card">
      {rows.map((r) => (
        <div
          key={r.key}
          className={cn(
            "flex items-start gap-3 px-3.5 py-3 transition-colors",
            r.done ? "opacity-55" : "hover:bg-accent/40",
          )}
        >
          {r.done ? (
            <span className="mt-[3px] text-13 text-delta-up" aria-label="Done">
              ✓
            </span>
          ) : (
            <StatusDot tone={KIND_TONE[r.kind]} className="mt-[7px]" />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span
                className={cn(
                  "text-13 font-black leading-snug text-foreground",
                  r.done && "line-through",
                )}
              >
                {r.title}
              </span>
              {r.badge ? (
                <Chip tone={KIND_TONE[r.kind]} className="text-11">
                  {r.badge}
                </Chip>
              ) : null}
            </div>
            <p className="mt-[3px] text-12p5 leading-[1.45] text-muted-foreground">
              {r.customerKey && r.customerName ? (
                <>
                  <Link
                    href={`/contacts/${encodeURIComponent(r.customerKey)}`}
                    className="font-bold text-foreground hover:underline"
                  >
                    {r.customerName}
                  </Link>{" "}
                  ·{" "}
                </>
              ) : null}
              {r.detail}
            </p>
          </div>

          {/* The figure that put this row where it is. Absent, not zeroed, when
              there is no defensible number behind it. */}
          <div className="shrink-0 pt-[1px] text-right">
            {r.valuePence != null ? (
              <div className={cn("text-13 font-black tabular-nums", TONE_TEXT.ok)}>
                {money(r.valuePence)}
              </div>
            ) : null}
            {!r.done ? (
              <Link
                href={r.href}
                className="mt-1 inline-block rounded-[7px] bg-foreground px-2.5 py-1 text-11p5 font-bold text-background transition-colors hover:bg-foreground/85"
              >
                {r.actionLabel}
              </Link>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
