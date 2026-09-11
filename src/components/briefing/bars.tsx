/**
 * Bars — every proportion the Briefing language draws, without a chart library.
 *
 * These are CSS widths and heights. Recharts (via the Tremor wrappers) costs a
 * `"use client"` boundary, a resize observer and a layout pass, which is a real
 * price to draw five rectangles on a server-rendered page. The rule of thumb:
 * if the block has no axes, no gridlines, no legend and no tooltip, every
 * reason to load a charting library is unused — draw it here.
 *
 * All server components.
 */
import { cn } from "@/lib/utils";
import { TONE_VAR, type Tone } from "./tone";

/* -------------------------------------------------------------- micro bar --- */

/**
 * A bare proportion track with no label and no value. The smallest unit — a
 * spend cell wants this under a right-aligned figure, and `BarRows` renders
 * through it so a labelled bar and an inline bar can never drift apart.
 */
export function MicroBar({
  pct,
  colorVar = "var(--chart-1)",
  title,
  className,
}: {
  pct: number;
  colorVar?: string;
  /** Hover explanation of what the proportion is OF. */
  title?: string;
  className?: string;
}) {
  return (
    <div title={title} className={cn("h-[7px] overflow-hidden rounded-[4px] bg-muted", className)}>
      <div
        className="h-full rounded-[4px]"
        style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: colorVar }}
      />
    </div>
  );
}

/* --------------------------------------------------------------- bar rows --- */

export interface BarRow {
  label: string;
  /** "1,096 · 74%" — count and share together; the design shows both. */
  value: string;
  pct: number;
  colorVar: string;
}

/** Labelled proportion bars — used where a donut would make the reader
 *  estimate angles to recover numbers they could simply be told. */
export function BarRows({ rows }: { rows: BarRow[] }) {
  return (
    <div className="flex flex-col gap-[11px]">
      {rows.map((r) => (
        <div key={r.label} className="flex flex-col gap-[5px]">
          <div className="flex justify-between gap-3 text-[12.5px]">
            <span className="font-bold text-foreground">{r.label}</span>
            <span className="tabular-nums text-muted-foreground">{r.value}</span>
          </div>
          <MicroBar pct={r.pct} colorVar={r.colorVar} />
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- split bar --- */

/**
 * ONE track divided into shares, not N independent bars.
 *
 * `BarRows` scales every bar to its own percentage, so two halves of a single
 * whole read as two unrelated measurements. When the point is that the parts
 * sum to something — assisted vs organic, new vs returning — the parts must
 * share a track.
 */
export function SplitBar({
  segments,
  height = 34,
  className,
}: {
  segments: { key: string; label: string; pct: number; colorVar: string; onDark?: boolean }[];
  height?: number;
  className?: string;
}) {
  const total = segments.reduce((a, s) => a + Math.max(0, s.pct), 0) || 1;
  return (
    <div
      className={cn("flex overflow-hidden rounded-[7px] bg-muted", className)}
      style={{ height }}
      role="img"
      aria-label={segments.map((s) => `${s.label} ${Math.round(s.pct)}%`).join(", ")}
    >
      {segments.map((s) => {
        const w = (Math.max(0, s.pct) / total) * 100;
        if (w <= 0) return null;
        return (
          <div
            key={s.key}
            className="flex min-w-0 items-center justify-center px-2"
            style={{ width: `${w}%`, background: s.colorVar }}
          >
            {/* A label only survives inside its own segment if the segment is
                wide enough to hold it; below that it would clip mid-word. */}
            {w >= 14 ? (
              <span
                className={cn(
                  "truncate text-[11.5px] font-black tabular-nums",
                  s.onDark ? "text-white" : "text-foreground",
                )}
              >
                {s.label} {Math.round(s.pct)}%
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------ column bars --- */

/**
 * Vertical bars with labels beneath — a period strip. `tone` highlights one
 * column against the rest, which is how the design says "this is the one you
 * are being shown" without a legend.
 */
export function ColumnBars({
  bars,
  height = 90,
  format,
  className,
}: {
  bars: { key: string; label: string; value: number; title?: string; tone?: Tone | "muted" }[];
  height?: number;
  /** Formats the value for the hover title and the screen-reader label. */
  format?: (n: number) => string;
  className?: string;
}) {
  const max = Math.max(...bars.map((b) => b.value), 0) || 1;
  const fmt = format ?? ((n: number) => n.toLocaleString());
  return (
    <div className={cn("flex items-end gap-[7px]", className)} style={{ height: height + 22 }}>
      {bars.map((b) => {
        const tone: Tone = b.tone === "muted" || b.tone == null ? "neutral" : b.tone;
        return (
          <div key={b.key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            <div className="flex w-full flex-1 items-end">
              <div
                title={b.title ?? `${b.label}: ${fmt(b.value)}`}
                className="w-full rounded-[4px]"
                style={{
                  height: `${Math.max(2, (b.value / max) * height)}px`,
                  background: b.tone === "muted" ? "var(--muted-foreground)" : TONE_VAR[tone],
                  opacity: b.tone === "muted" ? 0.28 : 1,
                }}
              />
            </div>
            <span className="w-full truncate text-center text-[11px] text-muted-foreground">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------- flow bars --- */

export interface FlowBarRow {
  label: string;
  a: number;
  b: number;
}

/**
 * Two series side by side per row, sharing ONE scale so the pair is comparable
 * — created vs closed, sent vs opened. The count is printed inside its own bar
 * rather than off to the right, so a row reads as two facts, not four.
 */
export function FlowBars({
  rows,
  aLabel,
  bLabel,
  aColorVar = "var(--chart-1)",
  bColorVar = "var(--chart-2)",
  format,
}: {
  rows: FlowBarRow[];
  aLabel: string;
  bLabel: string;
  aColorVar?: string;
  bColorVar?: string;
  format?: (n: number) => string;
}) {
  const max = Math.max(...rows.flatMap((r) => [r.a, r.b]), 0) || 1;
  const fmt = format ?? ((n: number) => n.toLocaleString());
  const bar = (v: number, color: string) => (
    <div className="flex h-[18px] flex-1 items-center">
      <div
        className="flex h-full items-center justify-end rounded-[4px] px-1.5"
        style={{ width: `${Math.max(2, (v / max) * 100)}%`, background: color }}
      >
        <span className="text-[10.5px] font-black tabular-nums text-white">{fmt(v)}</span>
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-[11px] font-black uppercase tracking-[0.07em] text-muted-foreground">
        <span className="w-[84px] shrink-0" />
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-[3px]" style={{ background: aColorVar }} aria-hidden />
          {aLabel}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-[3px]" style={{ background: bColorVar }} aria-hidden />
          {bLabel}
        </span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-3">
          <span className="w-[84px] shrink-0 truncate text-[12px] font-bold text-foreground">{r.label}</span>
          <div className="flex flex-1 flex-col gap-[3px]">
            {bar(r.a, aColorVar)}
            {bar(r.b, bColorVar)}
          </div>
        </div>
      ))}
    </div>
  );
}
