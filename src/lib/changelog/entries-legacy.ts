import type { ChangelogEntry } from "./types";

/** Changelog entries for the pre-0.4 / date-tagged line. New releases append to the TOP of the
 * current-minor file (ADR 0018 — one release, one entry). */
export const ENTRIES_LEGACY: ChangelogEntry[] = [
  {
    version: "0.3.3",
    date: "2026-07-06",
    title: "WordPress connection check",
    changes: [
      "The WordPress connector now has a real connection check: the installed plugin registers with the CRM, its own settings page confirms it reached the CRM, and “Test connection” here shows when your site last checked in and its plugin version.",
    ],
  },
  {
    version: "0.3.2",
    date: "2026-07-06",
    title: "Smarter “About this page”",
    changes: [
      "“About this page” (top-bar “?” → About tab) now reads the actual page you’re on — its real numbers and sections — and writes an extensive, specific explanation of what you’re looking at and what to do next, instead of a short generic blurb.",
    ],
  },
  {
    version: "0.3.1",
    date: "2026-07-06",
    title: "MCP read-only switch",
    changes: [
      "The MCP server now has a read-only switch (Settings → Account → MCP server access) — flip it on and connected AI clients can read the CRM but can’t create notes, tasks or tags.",
    ],
  },
  {
    version: "0.3.0",
    date: "2026-07-06",
    title: "Kaisha composer + security fixes",
    changes: [
      "Kaisha’s composer is redesigned — the model picker, mic and read-aloud toggle now sit inside the message box — and after each reply she suggests your next logical step as a one-tap bubble.",
      "Closed access gaps: the category, invoice and live-chat detail pages, plus the product CSV/comms APIs, now enforce login + role like the rest of the app; Cohorts and Sales analytics honour the “Store & analytics” role toggle server-side.",
      "Hardened sign-in — a bot can no longer lock a colleague out of their own account, and the real client IP is used for rate limits and the audit trail.",
    ],
  },
  {
    version: "0.2.0",
    date: "2026-07-06",
    title: "Roles & access manager",
    changes: [
      "New “CRM” user level, plus a Roles & access manager (Super Admin → Roles) to control what each user type sees.",
      "Fixed company pages that showed a blank/404 for names containing “/” or other special characters.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-07-06",
    title: "Security hardening & this page",
    changes: [
      "Cloudflare Turnstile bot-protection on the staff login (optional connector in Settings → Connectors).",
      "Distributed brute-force rate limiting on sign-in and two-factor codes.",
      "The workspace two-factor policy can require 2FA for everyone — now enforced before any page loads, not just hidden.",
      "Two-factor code entry is more forgiving of typos and no longer locks you out for as long.",
      "Embedded images (logos, signatures) now display in the email preview.",
      "More accurate product margins and repeat-rate: cost-import now handles thousands separators, and guest orders no longer skew windowed analytics.",
      "A whole-app review fixed page-access gaps, a few duplicate-send edge cases, and calendar/pipeline date glitches.",
      "This “What’s new” page.",
    ],
  },
  {
    version: "2026.07.05",
    date: "2026-07-05",
    title: "Kaisha, your AI copilot",
    changes: [
      "The copilot is now “Kaisha”, with a redesigned chat.",
      "Choose which AI model answers each chat.",
      "Talk to Kaisha and have replies read back aloud (voice in and out).",
      "Sandboxed HTML preview for inbound emails.",
      "Super Admin can turn the two-factor requirement off, optional, or required.",
    ],
  },
  {
    version: "2026.07.04",
    date: "2026-07-04",
    title: "Outreach & connectors",
    changes: [
      "Campaigns: one-shot broadcasts to a segment (email, SMS or WhatsApp), consent-checked per recipient.",
      "Settings → Connectors: a single place to manage and test every integration.",
      "Lead Finder prospect results now carry direct links and one-click save.",
      "Enriched single-company page: KPIs, revenue trend, products, deals, notes and activity.",
    ],
  },
];
