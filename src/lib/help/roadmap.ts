/**
 * Every article the guides will have, whether or not it is written yet.
 *
 * The corpus ships over several releases, but the relationships between articles
 * are known now — "consent and contact rules" genuinely relates to "GDPR
 * requests" whether or not the latter exists today. Deleting those links until
 * their target lands means re-deriving them later from memory, which is how
 * cross-references quietly stop existing.
 *
 * So forward references are allowed, and this list is what makes them safe: a
 * `related` slug must appear here, so a TYPO still fails the build while a
 * genuine not-yet-written article does not. `pendingSlugs()` may only shrink —
 * the same ratchet shape as PUBLIC_ROUTES in the route-auth manifest.
 */
import { allArticles } from "./registry";

export const ROADMAP: readonly string[] = [
  // start
  "what-is-this-app",
  "how-work-flows",
  "the-app-at-a-glance",
  "who-sees-what",
  "your-first-week",
  // setup
  "connect-your-store",
  "install-the-store-plugin",
  "sync-and-recompute",
  "connect-a-service",
  "import-and-export",
  "invite-your-team",
  "signing-in-and-security",
  // everyday
  "work-my-day",
  "the-contact-record",
  "companies-and-accounts",
  "handle-a-conversation",
  "make-a-call",
  "tasks-and-calendar",
  "notes-and-mentions",
  "browse-orders",
  "merge-duplicates",
  "find-anything",
  // sales
  "find-new-leads",
  "run-a-deal",
  "quote-to-order",
  "invoices-and-pay-links",
  "win-back-a-lapsed-account",
  // marketing
  "segments-and-lists",
  "build-a-segment",
  "run-a-campaign",
  "build-an-automation",
  "approve-automated-sends",
  "landing-pages",
  "popups-and-web-push",
  "templates-and-snippets",
  // strategy
  "ways-to-reach-an-account",
  "push-to-omnisend",
  "the-nine-plays",
  "automation-recipes",
  "channels-and-account-types",
  "sending-safely",
  // insight
  "store-pulse",
  "analytics",
  "products-and-margin",
  "cohorts-and-repeat-rate",
  "website-and-live",
  "ai-insights",
  // admin
  "super-admin-tour",
  "turn-features-on-and-off",
  "backups-and-restore",
  "gdpr-and-data-requests",
  "connect-an-ai-client-mcp",
  "janus-the-brain",
  "white-label-and-branding",
  // reference
  "glossary",
  "what-revenue-means",
  "how-customers-are-identified",
  "consent-and-contact-rules",
  "what-the-app-will-never-do",
  "surprises",
  "when-something-doesnt-work",
  "offline-and-mobile",
];

/** Planned but not yet written. Shrinks with every content release. */
export function pendingSlugs(): string[] {
  const live = new Set(allArticles().map((a) => a.article.slug));
  return ROADMAP.filter((s) => !live.has(s));
}
