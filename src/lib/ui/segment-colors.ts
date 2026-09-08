/**
 * Segment colour palette. Colours are stored as a palette KEY (not arbitrary
 * hex) so Tailwind classes stay static/JIT-safe. Each entry carries the full
 * class strings for a subtle chip, a solid dot and a card accent. A segment
 * with no colour falls back to a sensible default for its category.
 */
export interface SegmentColor {
  key: string;
  label: string;
  /** Subtle pill: tinted bg + readable text + faint border. */
  chip: string;
  /** Solid swatch / accent bar. */
  dot: string;
}

export const SEGMENT_PALETTE: SegmentColor[] = [
  { key: "violet", label: "Violet", chip: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25", dot: "bg-violet-500" },
  { key: "indigo", label: "Indigo", chip: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25", dot: "bg-indigo-500" },
  { key: "sky", label: "Sky", chip: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25", dot: "bg-sky-500" },
  { key: "teal", label: "Teal", chip: "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25", dot: "bg-teal-500" },
  { key: "emerald", label: "Emerald", chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25", dot: "bg-emerald-500" },
  { key: "lime", label: "Lime", chip: "bg-lime-500/10 text-lime-700 dark:text-lime-300 border-lime-500/25", dot: "bg-lime-500" },
  { key: "amber", label: "Amber", chip: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25", dot: "bg-amber-500" },
  { key: "orange", label: "Orange", chip: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25", dot: "bg-orange-500" },
  { key: "rose", label: "Rose", chip: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25", dot: "bg-rose-500" },
  { key: "pink", label: "Pink", chip: "bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-500/25", dot: "bg-pink-500" },
  { key: "slate", label: "Slate", chip: "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25", dot: "bg-slate-500" },
];

const BY_KEY: Record<string, SegmentColor> = Object.fromEntries(SEGMENT_PALETTE.map((c) => [c.key, c]));

/** Sensible default colour per segment category when none is set. */
const CATEGORY_DEFAULT: Record<string, string> = {
  rfm: "violet",
  lifecycle: "emerald",
  frequency: "sky",
  replenishment: "amber",
  value: "indigo",
  crosssell: "pink",
  product: "teal",
  custom: "slate",
};

/** Resolve a segment's colour from its stored key, falling back to its category. */
export function segmentColor(color?: string | null, category?: string | null): SegmentColor {
  if (color && BY_KEY[color]) return BY_KEY[color];
  const def = CATEGORY_DEFAULT[category ?? "custom"] ?? "slate";
  return BY_KEY[def] ?? BY_KEY.slate;
}
