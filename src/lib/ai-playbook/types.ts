/** Kaisha Playbook — a page-contextual AI advisor available from every page via
 * a side drawer. It reads the data relevant to the CURRENT page and returns a
 * set of grounded, actionable answers. The static operating-manual content still
 * lives in `src/lib/playbook.ts` (used by Segments/About); this module is the
 * live-advice layer. */

/** A single actionable recommendation. */
export interface PlaybookItem {
  title: string;
  detail: string;
  /** The number(s) this is grounded in, e.g. "12 VIPs at risk · £8.4k". */
  metric?: string;
  priority?: "high" | "medium" | "low";
}

/** The generated advice for one page context. */
export interface PlaybookAdviceData {
  headline: string;
  items: PlaybookItem[];
}

/** A "based on these numbers" chip shown in the drawer. */
export interface PlaybookChip {
  label: string;
  value: string;
}

/** Everything the drawer needs for the current page. */
export interface PlaybookResponse {
  /** Stable key for the resolved page context (e.g. "contacts", "pipeline"). */
  pageKey: string;
  /** Human label for the resolved context (e.g. "Contacts & retention"). */
  label: string;
  configured: boolean;
  headline: string;
  items: PlaybookItem[];
  chips: PlaybookChip[];
  model: string | null;
  createdAt: string | null;
  /** True when the returned advice came from cache older than the stale window. */
  stale: boolean;
  /** The caller's role (or a disabled plugin) doesn't cover this page's context.
   * A graceful-off signal, deliberately NOT a 403: the drawer is mounted on every
   * page, so an error status renders a dead "Try again" box on pages the user is
   * perfectly entitled to be on. */
  unavailable?: boolean;
}

/** Advice older than this is regenerated when the drawer is opened. */
export const PLAYBOOK_STALE_MS = 12 * 60 * 60 * 1000;
