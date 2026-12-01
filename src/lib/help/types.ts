/**
 * The content model for the in-app guides.
 *
 * THIS FILE IMPORTS NOTHING AT RUNTIME. Every content module under ./content/
 * imports only `import type` from here plus the authoring helpers below, and a
 * client component renders the result. `scripts/check-client-bundle.ts` hard-fails
 * if PGlite / the Neon driver / drizzle-neon-http / ioredis ever reach a browser
 * chunk — which is exactly what one stray `@/lib/plugins` import here would do.
 * That has already happened three times in this repo (analytics/queries.ts,
 * crm/preferences.ts, calendar/calendar.ts), each time because pure constants sat
 * in a module that also opened a database connection. ./import-graph.test.ts
 * catches it in 40ms instead of after a full build.
 *
 * `import type` is fine — it is erased before anything is emitted.
 */
import type { Role } from "@/lib/roles";

export type SectionId =
  | "start"
  | "setup"
  | "everyday"
  | "sales"
  | "marketing"
  | "strategy"
  | "insight"
  | "admin"
  | "reference";

/* ------------------------------ Gates ------------------------------------ */

/**
 * What a feature needs before it works.
 *
 * Used ONLY to badge an article, never to hide one. A support user who cannot
 * find an article has no way to tell whether it doesn't exist or isn't for them;
 * a badge saying "Manager and above" tells them what to ask an admin for.
 */
export type HelpGate =
  | { kind: "role"; min: Role }
  | { kind: "plugin"; id: PluginRef }
  | { kind: "commerce" }
  | { kind: "admin" }
  /** Something outside the app: a connected service, a plugin version, a Google
   *  Workspace plan. Free text because the conditions don't generalise. */
  | { kind: "needs"; text: string };

/**
 * Plugin ids, as literals.
 *
 * Deliberately NOT imported from `@/lib/plugins` — that module pulls in
 * `next/server` and `@/lib/settings`, and therefore the database. This union and
 * PLUGIN_LABELS below are pinned against the real registry by freshness.test.ts,
 * in both directions: no id here that isn't real, and no real plugin missing.
 */
export type PluginRef =
  | "store"
  | "stripe"
  | "superpayments"
  | "webpush"
  | "tracking"
  | "calls"
  | "livechat"
  | "leadfinder"
  | "deals"
  | "commerce"
  | "automation"
  | "campaigns"
  | "landing-pages"
  | "winback"
  | "notes"
  | "companies"
  | "dedup"
  | "ai-insights"
  | "dynamic-newsletters";

/** Display names, kept in step with `PLUGINS` by freshness.test.ts. */
export const PLUGIN_LABELS: Record<PluginRef, string> = {
  store: "Online store",
  stripe: "Stripe",
  superpayments: "Super Payments",
  webpush: "Web Push",
  tracking: "Tracking & popups",
  calls: "Calls",
  livechat: "Live chat",
  leadfinder: "Lead Finder",
  deals: "Deals & pipeline",
  commerce: "Commerce analytics",
  automation: "Automation",
  campaigns: "Campaigns",
  "landing-pages": "Landing pages",
  winback: "Win-back",
  notes: "Notes board",
  companies: "Companies",
  dedup: "Deduplication",
  "ai-insights": "AI Insights",
  "dynamic-newsletters": "Dynamic newsletters",
};

/* ------------------------------ Blocks ----------------------------------- */

/** A callout's colour and icon. `safety` is for the read-only guarantees — they
 *  are reassurance, not a warning, and should not read as one. */
export type CalloutTone = "note" | "tip" | "warning" | "safety";

export interface HelpStep {
  /** Inline markdown: **bold**, *italic*, `code`, [link](/route). */
  do: string;
  /** What you should see afterwards, or why it matters. */
  then?: string;
  /** The app route this step happens on — rendered as a jump link. */
  at?: string;
}

/**
 * What an article is made of.
 *
 * A typed union rather than a markdown string, for four reasons the corpus
 * actually needs: heading anchors (a markdown renderer would have to invent and
 * parse them), tables, callouts, and embeds over live registries. The fifth
 * reason is the important one — `ArticleBody`'s switch ends in a `never` check,
 * so adding a block type is a compile error until the renderer handles it. That
 * is the only structural guarantee available in a repo with no render tests.
 */
export type HelpBlock =
  | { t: "p"; text: string }
  | { t: "h"; id: string; text: string }
  | { t: "bullets"; items: string[] }
  | { t: "steps"; items: HelpStep[] }
  | { t: "callout"; tone: CalloutTone; title: string; text: string }
  | { t: "table"; head: string[]; rows: string[][]; caption?: string }
  | { t: "defs"; items: { term: string; text: string }[] }
  | { t: "route"; href: string; label: string; sub?: string }
  | { t: "embed"; source: StaticEmbed };

/**
 * Content this app already holds, rendered in place rather than restated.
 *
 * Every one of these resolves from a module that imports nothing, so the client
 * renderer can expand them directly. Anything needing the request (live plugin
 * state, the signed-in user) is NOT here — that arrives as resolved props from
 * the server page instead.
 */
export type StaticEmbed =
  | { id: "concepts" }
  | { id: "targeting-ways" }
  | { id: "plays" }
  | { id: "automation-recipes" }
  | { id: "channels" }
  | { id: "account-types" }
  | { id: "tips" }
  | { id: "workflow" }
  | { id: "glossary"; group: string };

/* ------------------------------ Articles --------------------------------- */

export interface HelpArticle {
  slug: string;
  title: string;
  /** One sentence. Shown on section cards, in ⌘K, and cited by AI answers. */
  summary: string;
  /** Terms someone might type that don't appear in the body ("VAT", "why can't I"). */
  keywords: string[];
  /** Badged, never used to hide. */
  gates?: HelpGate[];
  /** App routes this article documents. Drives the "?" modal's guide tab. */
  routes?: string[];
  related?: string[];
  /** Appends a server-rendered panel over a live registry, so the article cannot
   *  go stale when a plugin or role is added. */
  live?: "plugins" | "roles";
  body: HelpBlock[];
}

export interface HelpSection {
  id: SectionId;
  title: string;
  summary: string;
  /** Icon NAME, not the component — keeps this module React-free, which is what
   *  lets breadcrumbs.ts and every test import the registry. */
  icon: string;
  articles: HelpArticle[];
}

/* --------------------------- Authoring helpers --------------------------- */
/* Short names on purpose: a 61-article corpus is a lot of literals, and these
 * let a body read close to the markdown it replaces. */

export const p = (text: string): HelpBlock => ({ t: "p", text });
export const h = (id: string, text: string): HelpBlock => ({ t: "h", id, text });
export const ul = (...items: string[]): HelpBlock => ({ t: "bullets", items });
export const steps = (...items: HelpStep[]): HelpBlock => ({ t: "steps", items });
export const note = (title: string, text: string): HelpBlock => ({ t: "callout", tone: "note", title, text });
export const tip = (title: string, text: string): HelpBlock => ({ t: "callout", tone: "tip", title, text });
export const warn = (title: string, text: string): HelpBlock => ({ t: "callout", tone: "warning", title, text });
export const safe = (title: string, text: string): HelpBlock => ({ t: "callout", tone: "safety", title, text });
export const table = (head: string[], rows: string[][], caption?: string): HelpBlock => ({ t: "table", head, rows, caption });
export const defs = (...items: { term: string; text: string }[]): HelpBlock => ({ t: "defs", items });
export const go = (href: string, label: string, sub?: string): HelpBlock => ({ t: "route", href, label, sub });
export const embed = (source: StaticEmbed): HelpBlock => ({ t: "embed", source });
