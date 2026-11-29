/**
 * Which guide covers which page — a client-safe lookup.
 *
 * THIS FILE IMPORTS NOTHING, deliberately, and that is the whole reason it
 * exists. The natural way to answer "which guide covers /contacts?" is to ask
 * the registry, but the caller is the top-bar "?" button: a client component
 * mounted on every route. Importing the registry there would ship every
 * article's prose to every user on every page — the same shape as the bug that
 * put a WebAssembly Postgres in the browser bundle earlier.
 *
 * So this is a hand-listed copy, exactly like PLUGIN_LABELS, and like that one
 * it is pinned in BOTH directions by route-guides.test.ts: no entry here that
 * the registry doesn't have, and no article claiming a route that isn't here.
 * A copy that isn't checked is a copy that drifts.
 */

export interface RouteGuide {
  href: string;
  title: string;
  /** One sentence, so the tab can say what the guide covers before you open it. */
  summary: string;
  section: string;
}

/** Keyed by app route. Resolved longest-prefix-first — see `guideForRoute`. */
export const ROUTE_GUIDES: Record<string, RouteGuide> = {
  "/leads": {
    href: "/help/sales/find-new-leads",
    title: "Find new leads",
    summary: "Search the map for businesses, enrich them, and bring them in as contacts.",
    section: "Selling",
  },
  "/deals": {
    href: "/help/sales/run-a-deal",
    title: "Work a deal through the pipeline",
    summary: "One opportunity, moving through stages, with a forecast that weights itself.",
    section: "Selling",
  },
  "/winback": {
    href: "/help/sales/win-back-a-lapsed-account",
    title: "Win back a lapsed account",
    summary: "Customers who've stopped ordering, ranked by how likely they are to return.",
    section: "Selling",
  },
  "/segments": {
    href: "/help/marketing/segments-and-lists",
    title: "Segments and lists",
    summary: "Two ways to hold a group of people, and why the difference matters.",
    section: "Marketing",
  },
  "/campaigns": {
    href: "/help/marketing/run-a-campaign",
    title: "Run a campaign",
    summary: "One message to a group, once — built, previewed, checked and sent.",
    section: "Marketing",
  },
  "/automation": {
    href: "/help/marketing/build-an-automation",
    title: "Build an automation",
    summary: "A sequence people enter on a trigger and walk through over time.",
    section: "Marketing",
  },
  "/landing-pages": {
    href: "/help/marketing/landing-pages",
    title: "Landing pages",
    summary: "Build a page, publish it, and capture leads straight into contacts.",
    section: "Marketing",
  },
  "/settings/templates": {
    href: "/help/marketing/templates-and-snippets",
    title: "Templates and reusable content",
    summary: "Save a message once, keep it consistent, and personalise it safely.",
    section: "Marketing",
  },
  "/analytics": {
    href: "/help/insight/analytics",
    title: "Analytics",
    summary: "The deeper cuts — retention, cadence, order value, products and cross-sell.",
    section: "Figures and insight",
  },
  "/products": {
    href: "/help/insight/products-and-margin",
    title: "Products, categories and margin",
    summary: "What sells, how often it's rebought — and why margin needs cost data first.",
    section: "Figures and insight",
  },
  "/cohorts": {
    href: "/help/insight/cohorts-and-repeat-rate",
    title: "Cohorts and repeat rate",
    summary: "Whether each month's new customers came back — the honest test of retention.",
    section: "Figures and insight",
  },
  "/live": {
    href: "/help/insight/website-and-live",
    title: "Who's on your site right now",
    summary: "Live visitors matched to their contact record, if tracking is installed.",
    section: "Figures and insight",
  },
  "/insights": {
    href: "/help/insight/ai-insights",
    title: "AI Insights",
    summary: "What the AI is allowed to do — read your figures and explain them, never invent them.",
    section: "Figures and insight",
  },
  "/admin": {
    href: "/help/admin/super-admin-tour",
    title: "What's in Super Admin",
    summary: "The screens only a Super Admin sees, and what each is for.",
    section: "Running the workspace",
  },
  "/admin/plugins": {
    href: "/help/admin/turn-features-on-and-off",
    title: "Turn features on and off",
    summary: "Plugins are the switch that makes a whole feature exist, or not.",
    section: "Running the workspace",
  },
  "/admin/backups": {
    href: "/help/admin/backups-and-restore",
    title: "Backups and restoring",
    summary: "What's backed up, what isn't, and what a restore overwrites.",
    section: "Running the workspace",
  },
  "/settings/export": {
    href: "/help/admin/gdpr-and-data-requests",
    title: "Data requests — export and erasure",
    summary: "Answering \"what do you hold on me?\" and \"delete me\" — and what erasure can't undo.",
    section: "Running the workspace",
  },
  "/janus": {
    href: "/help/admin/janus-the-brain",
    title: "Janus, the brain",
    summary: "What Janus does on its own, what it has to ask for, and how to stop it.",
    section: "Running the workspace",
  },
  "/admin/janus": {
    href: "/help/admin/janus-the-brain",
    title: "Janus, the brain",
    summary: "What Janus does on its own, what it has to ask for, and how to stop it.",
    section: "Running the workspace",
  },
  "/admin/mcp": {
    href: "/help/admin/connect-an-ai-client-mcp",
    title: "Connect an AI client (MCP)",
    summary: "Letting Claude, Cursor or VS Code read this workspace — read-only, per person.",
    section: "Running the workspace",
  },
  "/admin/white-label": {
    href: "/help/admin/white-label-and-branding",
    title: "White-label and branding",
    summary: "Make the app your own — name, logo, colour, and your own domain.",
    section: "Running the workspace",
  },
  "/admin/roles": {
    href: "/help/start/who-sees-what",
    title: "Roles, plugins, and why a screen is missing",
    summary: "The two separate reasons a feature might not be there, and how to tell them apart.",
    section: "Start here",
  },
  "/settings/connectors": {
    href: "/help/setup/connect-a-service",
    title: "The Connectors screen",
    summary: "Every external service in one place — and why “configured” isn't “working”.",
    section: "Connect and set up",
  },
  "/settings/data": {
    href: "/help/setup/sync-and-recompute",
    title: "How data arrives, and when the numbers refresh",
    summary: "The difference between syncing and recomputing, and why a figure might lag.",
    section: "Connect and set up",
  },
  "/settings/import": {
    href: "/help/setup/import-and-export",
    title: "Import contacts and costs, export everything",
    summary: "Getting data in by CSV, getting it out again, and what unlocks margin.",
    section: "Connect and set up",
  },
  "/settings/users": {
    href: "/help/setup/invite-your-team",
    title: "Invite staff and set what they can see",
    summary: "Adding people, choosing a role, and narrowing access further.",
    section: "Connect and set up",
  },
  "/dashboard": {
    href: "/help/everyday/work-my-day",
    title: "Work My Day",
    summary: "The one screen that tells you what to do instead of waiting to be asked.",
    section: "Everyday work",
  },
  "/contacts": {
    href: "/help/everyday/the-contact-record",
    title: "The contact record",
    summary: "Everything known about one customer, and which parts change what you do.",
    section: "Everyday work",
  },
  "/companies": {
    href: "/help/everyday/companies-and-accounts",
    title: "Companies and whole accounts",
    summary: "Several buyers at one clinic, seen as one account.",
    section: "Everyday work",
  },
  "/inbox": {
    href: "/help/everyday/handle-a-conversation",
    title: "Handle an inbound conversation",
    summary: "Every channel in one inbox, with consent checked when you send.",
    section: "Everyday work",
  },
  "/calendar": {
    href: "/help/everyday/tasks-and-calendar",
    title: "Tasks, calendar and your own Google",
    summary: "Everything with a date, and two-way sync with your calendar.",
    section: "Everyday work",
  },
  "/notes": {
    href: "/help/everyday/notes-and-mentions",
    title: "Notes and what stays private",
    summary: "Writing things down, and who can read them.",
    section: "Everyday work",
  },
  "/orders": {
    href: "/help/everyday/browse-orders",
    title: "Orders — and what you can't change here",
    summary: "Every order from your shop, plus your quotes.",
    section: "Everyday work",
  },
  "/contacts/duplicates": {
    href: "/help/reference/how-customers-are-identified",
    title: "How customers are identified, merged and un-merged",
    summary: "Email is the identity. What that means for guests, duplicates and merges.",
    section: "Reference",
  },
};

/**
 * The guide for a page, by longest prefix.
 *
 * Deliberately the SAME walk as getPageHelp() — exact, then the two-segment
 * parent, then the first segment — so every tab in the "?" modal agrees on what
 * "this page" means.
 */
export function guideForRoute(pathname: string): RouteGuide | null {
  // Offering "read the guide for this page" while you are reading a guide is a loop.
  if (pathname === "/help" || pathname.startsWith("/help/")) return null;
  const parts = pathname.split("/");
  return (
    ROUTE_GUIDES[pathname] ??
    ROUTE_GUIDES[parts.slice(0, 3).join("/")] ??
    ROUTE_GUIDES[`/${parts[1] ?? ""}`] ??
    null
  );
}
