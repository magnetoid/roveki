/**
 * The tone vocabulary — the one place that decides what "at risk" looks like.
 *
 * Before this module the same five states were spelled four different ways: a
 * private `DOT` map in DataHealth, a private `dot` const in QueueCard, and
 * ad-hoc `bg-amber-500/10` washes scattered through feature components. Each
 * new screen added a fifth spelling, and they drifted — an amber that meant
 * "due soon" on one page meant "degraded" on another.
 *
 * Five tones, no more. If a screen wants a sixth meaning it should re-use one
 * of these rather than widen the set: the reader is learning a colour language,
 * and a language with nine words for "bad" is not a language.
 *
 * Dots deliberately reuse the chart/delta CSS tokens rather than the Tailwind
 * palette, because those tokens already carry a dark-mode pair and are what the
 * shipped dashboard draws with — swapping them would repaint working screens.
 * Tints use the Tailwind palette with a /10 wash, which is what the rest of the
 * app already does in ~150 places.
 */

export type Tone = "ok" | "warn" | "risk" | "info" | "neutral";

/** Solid fill for a status dot. */
export const TONE_DOT: Record<Tone, string> = {
  ok: "bg-delta-up",
  warn: "bg-chart-4",
  risk: "bg-delta-down",
  info: "bg-chart-1",
  neutral: "bg-muted-foreground/40",
};

/** Foreground colour for text that IS the status (a verdict, a delta, a pill). */
export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-delta-up",
  warn: "text-amber-600 dark:text-amber-400",
  risk: "text-delta-down",
  info: "text-sky-700 dark:text-sky-400",
  neutral: "text-muted-foreground",
};

/** Border + wash for a tinted ground (a callout, a pill, a header strip). */
export const TONE_TINT: Record<Tone, string> = {
  ok: "border-emerald-500/25 bg-emerald-500/10",
  warn: "border-amber-500/25 bg-amber-500/10",
  risk: "border-rose-500/25 bg-rose-500/10",
  info: "border-sky-500/25 bg-sky-500/10",
  neutral: "border-border bg-muted/40",
};

/** CSS custom-property reference, for inline `style` on a bar fill. */
export const TONE_VAR: Record<Tone, string> = {
  ok: "var(--delta-up)",
  warn: "var(--chart-4)",
  risk: "var(--delta-down)",
  info: "var(--chart-1)",
  neutral: "var(--muted-foreground)",
};
