/**
 * Feedback context — the environment auto-captured with a "Send feedback" report
 * so an admin can reproduce and process it correctly without a back-and-forth.
 * Client-safe (types only, no DB imports); schema.ts references it for the
 * feedback.context jsonb column.
 */
export interface FeedbackContext {
  /** Full href the reporter was on (path + query + hash), not just the pathname. */
  url?: string;
  /** Where they came from (document.referrer), if any. */
  referrer?: string;
  /** App build string, e.g. "v0.4.7 · a1b2c3d" — which build the bug is on. */
  appVersion?: string;
  /** Browser window size — the #1 clue for layout/responsive bugs. */
  viewport?: { w: number; h: number };
  /** Physical screen size. */
  screen?: { w: number; h: number };
  /** Device pixel ratio (retina / zoom). */
  dpr?: number;
  /** "light" | "dark" — which theme was active. */
  theme?: string;
  /** navigator.language, e.g. "en-GB". */
  language?: string;
  /** IANA timezone, e.g. "Europe/London" — for time-sensitive reports. */
  timezone?: string;
  /** OS/platform hint (navigator.userAgentData.platform, else navigator.platform). */
  platform?: string;
  /** Whether the browser was online at report time. */
  online?: boolean;
  /** Reporter's role — filled server-side from the session, not the client. */
  role?: string;
  /** Client-clock ISO timestamp of the report (createdAt is the server clock). */
  reportedAt?: string;
}
