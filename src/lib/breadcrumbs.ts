/**
 * Breadcrumb trail derivation from the current pathname. Client-safe (pure data).
 * The last crumb is the active page (rendered slightly larger, no link); earlier
 * crumbs link to their section. Detail pages can override a dynamic segment's
 * label via the breadcrumb store (see [breadcrumb-store]).
 */
export interface Crumb {
  label: string;
  href?: string; // absent on the active (last) crumb
}

/** Full-path → label. Longest paths win because we resolve per cumulative path. */
const LABELS: Record<string, string> = {
  // Only the root. Guide section and article crumbs are registered by the pages
  // themselves via <SetBreadcrumb>, NOT generated here — this module is imported
  // by a client component, so pulling the guide registry in would ship every
  // article's prose to every user on every route. That is the same shape as the
  // bug that put PGlite in the browser bundle; the post-mount label swap is the
  // cheaper price.
  "/help": "Help & guides",
  "/": "Store Pulse",
  "/dashboard": "My Day",
  "/calendar": "Calendar & tasks",
  // Must match the sidebar label ("Conversations") — the clicked nav label and
  // the resulting page title should never disagree.
  "/inbox": "Conversations",
  "/contacts": "Contacts",
  "/contacts/duplicates": "Duplicates",
  "/companies": "Companies",
  "/leads": "Lead Finder",
  "/deals": "Deals",
  "/pipeline": "Pipeline",
  "/winback": "Win-back",
  "/janus": "Janus",
  "/automation": "Automation",
  "/automation/approvals": "Approvals",
  "/campaigns": "Campaigns",
  "/landing-pages": "Landing pages",
  "/analytics": "Analytics",
  "/analytics/sales": "Sales analytics",
  "/analytics/website": "Website",
  "/segments": "Segments",
  "/products": "Products",
  "/products/category": "Categories",
  "/invoices": "Invoices",
  "/cohorts": "Cohorts",
  "/chat": "Chat",
  "/chat/playground": "Playground",
  // Settings
  "/settings": "Settings",
  "/settings/account": "Account",
  "/settings/email": "Mail",
  "/settings/tasks": "Tasks",
  "/settings/preferences": "Preferences",
  "/settings/notifications": "Notifications",
  "/settings/connectors": "Connectors",
  "/settings/twilio": "Twilio",
  "/settings/connections": "Connections",
  "/settings/channels": "Channels",
  "/settings/chat": "Chat",
  "/settings/brand": "Brand",
  "/settings/templates": "Templates",
  "/settings/tracking": "Tracking & popups",
  "/settings/push": "Web Push",
  "/settings/ai": "AI",
  "/settings/costs": "Product costs",
  "/settings/data": "Data",
  "/settings/import": "Import",
  "/settings/export": "Export",
  "/settings/users": "Users",
  "/settings/audit": "Audit log",
  "/settings/api": "API",
  "/settings/project": "Project",
  "/settings/calendar": "Calendar",
  // Super Admin
  "/admin": "Super Admin",
  "/admin/plugins": "Plugins",
  "/admin/janus": "Janus",
  "/admin/plugins/stripe": "Stripe",
  "/admin/plugins/superpayments": "Super Payments",
  "/admin/plugins/leadfinder": "Lead Finder",
  "/admin/backups": "Backups",
  "/admin/system": "System",
  "/admin/feedback": "Feedback",
  "/admin/google": "Google",
};

/** For an unlabelled, id-like final segment, fall back to the parent's singular
 * noun ("Contact") rather than an ugly humanised id ("C Abc123"). */
const PARENT_ITEM: Record<string, string> = {
  "/contacts": "Contact",
  "/deals": "Deal",
  "/companies": "Company",
  "/automation": "Automation",
  "/campaigns": "Campaign",
  "/landing-pages": "Landing page",
  "/products": "Product",
  "/products/category": "Category",
  "/invoices": "Invoice",
  "/segments": "Segment",
  "/chat": "Conversation",
};

/** Path prefixes that have a label but no page of their own — the crumb renders
 * as plain text (linking it would 404). */
const NO_PAGE = new Set(["/products/category"]);

/** Title-case a slug for display ("tracking-popups" → "Tracking Popups"). */
function humanize(seg: string): string {
  const s = decodeURIComponent(seg);
  return s.replace(/[-_]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function buildTrail(pathname: string, overrides: Record<string, string> = {}): Crumb[] {
  if (pathname === "/") return [{ label: LABELS["/"] }];
  const segs = pathname.split("/").filter(Boolean);
  const crumbs: Crumb[] = [];
  let acc = "";
  segs.forEach((seg, i) => {
    const parent = acc || "/";
    acc += `/${seg}`;
    const isLast = i === segs.length - 1;
    // Prefer an explicit override (a detail page's entity name), then a known
    // label. Otherwise an unlabelled child of a detail-parent is an entity id —
    // show the parent's singular noun ("Contact") rather than a humanised id
    // ("Abc"). Readable sub-routes are all in LABELS, so this is safe.
    const label = overrides[acc] ?? LABELS[acc] ?? PARENT_ITEM[parent] ?? humanize(seg);
    crumbs.push(isLast || NO_PAGE.has(acc) ? { label } : { label, href: acc });
  });
  return crumbs;
}
