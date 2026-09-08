/**
 * App changelog — shown on /version and linked from the account menu (top-right).
 * Newest first. Keep entries user-facing (what changed for the team), not
 * internal commit detail.
 *
 * CONVENTION (ADR 0018): every push appends its OWN entry keyed by the new
 * package version ("0.4.20"-style) — never extend an existing entry. One
 * release = one entry, so the timeline reads as real history.
 */
export interface ChangelogEntry {
  /** Release label — the package version ("0.4.19"); older aggregate entries use a date. */
  version: string;
  /** ISO date (YYYY-MM-DD) the release shipped. */
  date: string;
  /** One-line headline for the release. */
  title: string;
  /** User-facing bullet points. */
  changes: string[];
}
