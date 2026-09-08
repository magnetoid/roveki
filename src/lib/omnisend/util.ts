/** Shared Omnisend sync helpers (used by the campaigns + contacts READ syncs). */

/** Parse an Omnisend API timestamp, or null when missing/invalid. */
export function tsOrNull(s?: string): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
