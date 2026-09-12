/**
 * Rows — the list and table forms of the Briefing language.
 *
 * Four shapes that between them covered every list on eighteen artboards:
 * a label/value fact, a dot-led item, a person, and a small table. They exist
 * because `flex justify-between` was already hand-rolled in a dozen feature
 * components with a dozen slightly different paddings.
 *
 * All server components.
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import { StatusDot } from "./chips";
import { TONE_TEXT, type Tone } from "./tone";

/* -------------------------------------------------------------- fact rows --- */

export interface FactRow {
  label: string;
  value: React.ReactNode;
  /** Colours the VALUE, not the label — the fact is what has a state. */
  tone?: Tone;
  /** Sub-line beneath, for the explanation ADR 0011 asks for. */
  hint?: string;
  href?: string;
  /** A control in the value slot, for settings-style rows. */
  control?: React.ReactNode;
}

/**
 * Label left, value right. The workhorse: inspector panels, send plans,
 * settings rails and context cards are all this row with different contents.
 */
export function FactRows({ rows, className }: { rows: FactRow[]; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-[9px]", className)}>
      {rows.map((r) => {
        const value = (
          <span className={cn("text-right text-[12.5px] font-bold tabular-nums", TONE_TEXT[r.tone ?? "neutral"], !r.tone && "text-foreground")}>
            {r.value}
          </span>
        );
        return (
          <div key={r.label} className="flex flex-col gap-[2px]">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[12.5px] text-label">{r.label}</span>
              {r.control ?? (r.href ? (
                <Link href={r.href} className="hover:underline">
                  {value}
                </Link>
              ) : (
                value
              ))}
            </div>
            {r.hint ? <span className="text-[11.5px] leading-[1.45] text-muted-foreground">{r.hint}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------- dot list --- */

/**
 * Dot + bold title + muted sub-line. `QueueCard` is the card form of the same
 * idea, built around one big count; this is the list form, for when there are
 * several and none of them is the headline.
 */
export function DotList({
  items,
  empty,
  footer,
}: {
  items: { key: string; tone: Tone; title: React.ReactNode; detail?: React.ReactNode; href?: string }[];
  /** Shown instead of the list when it is empty — an empty state is an answer. */
  empty: React.ReactNode;
  footer?: React.ReactNode;
}) {
  if (items.length === 0) {
    return <div className="text-[12.5px] leading-[1.5] text-muted-foreground">{empty}</div>;
  }
  return (
    <div className="flex flex-col gap-[10px]">
      {items.map((i) => {
        const body = (
          <>
            <StatusDot tone={i.tone} className="mt-[6px]" />
            <span className="min-w-0">
              <span className="block text-[12.5px] font-bold text-foreground">{i.title}</span>
              {i.detail ? (
                <span className="mt-[2px] block text-[12px] leading-[1.45] text-muted-foreground">{i.detail}</span>
              ) : null}
            </span>
          </>
        );
        return i.href ? (
          <Link key={i.key} href={i.href} className="flex gap-2 rounded-[6px] transition-colors hover:bg-accent/50">
            {body}
          </Link>
        ) : (
          <div key={i.key} className="flex gap-2">
            {body}
          </div>
        );
      })}
      {footer ? <div className="pt-1 text-[12px] text-muted-foreground">{footer}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------- person row --- */

/** Two-letter monogram. Falls back to "?" so a nameless record still aligns. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * A person or account in a list: monogram, name, tonal badges, a context line
 * and one action. Used by the live feed, approvals and any "who needs you"
 * list — the badges carry WHY the row is here, which is the only reason a
 * reader scanning twenty rows can pick one.
 */
export function PersonRow({
  name,
  href,
  badges,
  detail,
  action,
  highlight,
}: {
  name: string;
  href?: string;
  badges?: { key: string; tone: Tone; label: string; why?: string }[];
  detail: React.ReactNode;
  action?: React.ReactNode;
  /** Lifts the row for the one that matters most in the list. */
  highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[7px] border p-3",
        highlight ? "border-foreground/25 bg-accent/40" : "bg-card",
      )}
    >
      <span
        className="mt-[1px] inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-black text-foreground"
        aria-hidden
      >
        {initialsOf(name)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {href ? (
            <Link href={href} className="text-[13px] font-bold text-foreground hover:underline">
              {name}
            </Link>
          ) : (
            <span className="text-[13px] font-bold text-foreground">{name}</span>
          )}
          {badges?.map((b) => (
            <span
              key={b.key}
              title={b.why}
              className={cn("text-[11px] font-black uppercase tracking-[0.04em]", TONE_TEXT[b.tone])}
            >
              {b.label}
            </span>
          ))}
        </div>
        <div className="mt-[3px] text-[12.5px] leading-[1.5] text-muted-foreground">{detail}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------- mini table --- */

export interface MiniColumn {
  key: string;
  label: string;
  align?: "left" | "right";
  width?: string;
}

/**
 * A small table with an uppercase header strip and per-column alignment, for
 * the 4-to-6 row tables that sit inside a panel. The app's full `ui/table` is
 * the right thing for a paginated 50-row list; this is for the five rows that
 * support a finding.
 */
export function MiniTable({
  columns,
  rows,
  empty,
  footer,
}: {
  columns: MiniColumn[];
  rows: { key: string; cells: React.ReactNode[]; tone?: Tone; href?: string }[];
  empty: React.ReactNode;
  footer?: React.ReactNode;
}) {
  if (rows.length === 0) {
    return <div className="text-[12.5px] leading-[1.5] text-muted-foreground">{empty}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                style={c.width ? { width: c.width } : undefined}
                className={cn(
                  "border-b pb-[7px] text-[10.5px] font-black uppercase tracking-[0.07em] text-muted-foreground",
                  c.align === "right" ? "text-right" : "text-left",
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b last:border-b-0">
              {r.cells.map((cell, i) => (
                <td
                  key={columns[i]?.key ?? i}
                  className={cn(
                    "py-[9px] align-top",
                    columns[i]?.align === "right" ? "text-right tabular-nums" : "text-left",
                    i === 0 ? "font-bold text-foreground" : "text-muted-foreground",
                    r.tone && i === r.cells.length - 1 ? TONE_TEXT[r.tone] : null,
                  )}
                >
                  {r.href && i === 0 ? (
                    <Link href={r.href} className="hover:underline">
                      {cell}
                    </Link>
                  ) : (
                    cell
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {footer ? <div className="pt-2 text-[12px] text-muted-foreground">{footer}</div> : null}
    </div>
  );
}
