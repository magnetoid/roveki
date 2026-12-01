/**
 * Plugin registry (ADR 0014: modular / plugin-based architecture).
 *
 * The app is a small always-on core plus pluggable, non-core features. Each
 * plugin can be toggled on/off from Super Admin → Plugins; when off, its feature
 * (nav entry, pages, APIs, cron work) is hidden/blocked. Enabled state lives in
 * the settings blob (settings.ts `plugins` map); this module holds the static
 * metadata + resolution helpers. To add a plugin: append to PLUGINS, declare the
 * pages and API routes it owns in `surfaces`, and gate them with
 * `isPluginEnabled(id)` / `guardPlugin(id)` / the nav `plugin` marker.
 *
 * `defaultEnabled`: brand-new features default OFF (opt-in). Features that were
 * already shipped default ON so converting them to plugins doesn't remove them —
 * they simply become toggleable.
 */
import { NextResponse } from "next/server";
import {
  pluginEnabledMap,
  getStripeConfig,
  getSuperConfig,
  getLeadFinderConfig,
  isPushConfigured,
  isTwilioConfigured,
  isWooConfigured,
  isMedusaConfigured,
  getDynamicNewsletterSettings,
  isChatConfigured,
  publicAppUrl,
  publicBaseUrl,
} from "@/lib/settings";

export interface PluginMeta {
  id: string;
  name: string;
  category: string;
  description: string;
  /** Config page (its own /admin/plugins/<id>, or an existing Settings page). */
  configHref?: string;
  /** The app feature this plugin powers. */
  featureHref?: string;
  /** Default on/off before an admin sets it explicitly. */
  defaultEnabled: boolean;
  /**
   * Ids of plugins this one cannot run without. While any of them resolves off,
   * this plugin is off too — its own stored on/off choice is kept, and applies
   * again the moment they are back on.
   */
  requires?: readonly string[];
  /**
   * The page and API path prefixes this plugin owns ("/winback", "/api/deals").
   * A prefix covers the path itself and everything beneath it. Every page.tsx
   * and route.ts under one must carry this plugin's gate — checked by
   * src/lib/test/plugin-gate-manifest.test.ts, so a forgotten gate fails the
   * build instead of shipping a feature its switch cannot turn off.
   */
  surfaces: {
    pages: readonly string[];
    /**
     * Pages owned by exact route, NOT as a prefix: "/analytics" is the store's
     * overview while "/analytics/sales" and "/analytics/website" belong to other
     * plugins, and "/" would otherwise cover the whole app.
     */
    exactPages?: readonly string[];
    api: readonly string[];
  };
}

export const PLUGINS = [
  {
    id: "store",
    name: "Online store",
    category: "Commerce",
    description:
      "Your connected online store (WooCommerce or Medusa). Switch it off if you have no online store: the store screens and the plugins that need one switch off with it.",
    configHref: "/settings/connectors",
    featureHref: "/",
    defaultEnabled: true,
    surfaces: {
      pages: ["/orders", "/settings/costs"],
      exactPages: ["/", "/analytics"],
      api: ["/api/orders", "/api/pulse", "/api/costs"],
    },
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Payments",
    description:
      "Create, email and collect payment on customer invoices via Stripe. Powers the Invoices section.",
    configHref: "/admin/plugins/stripe",
    featureHref: "/invoices",
    defaultEnabled: false,
    surfaces: { pages: ["/invoices", "/admin/plugins/stripe"], api: ["/api/invoices", "/api/stripe"] },
  },
  {
    id: "superpayments",
    name: "Super Payments",
    category: "Payments",
    description:
      "Generate Super Payments payment links on deals and collect payment (customers earn cashback). Marked paid via webhook.",
    configHref: "/admin/plugins/superpayments",
    featureHref: "/deals",
    defaultEnabled: false,
    surfaces: { pages: ["/admin/plugins/superpayments"], api: ["/api/superpayments"] },
  },
  {
    id: "webpush",
    name: "Web Push",
    category: "Channels",
    description:
      "Browser push notifications (VAPID) captured from the website snippet, with broadcasts to customers. Powers Settings → Web Push.",
    configHref: "/settings/push",
    featureHref: "/settings/push",
    defaultEnabled: true,
    surfaces: { pages: ["/settings/push"], api: ["/api/push"] },
  },
  {
    id: "tracking",
    name: "Tracking & popups",
    category: "Website",
    description:
      "On-site behaviour tracking + popup campaigns from the website snippet. Powers Settings → Tracking and the Website analytics.",
    configHref: "/settings/tracking",
    featureHref: "/analytics/website",
    defaultEnabled: true,
    surfaces: { pages: ["/settings/tracking", "/analytics/website", "/live"], api: ["/api/track", "/api/popups", "/api/presence"] },
  },
  {
    id: "calls",
    name: "Calls",
    category: "Channels",
    description:
      "Click-to-call clients over Twilio Voice — your phone rings first, then the client is bridged in. Calls are recorded and transcribed to searchable text in Conversations.",
    configHref: "/settings/connectors",
    featureHref: "/inbox?channel=call",
    defaultEnabled: false,
    surfaces: { pages: [], api: ["/api/calls"] },
  },
  {
    id: "livechat",
    name: "Live chat",
    category: "Channels",
    description:
      "Embeddable website chat widget — visitor conversations land in Conversations and link to their customer record. Turning this off hides the widget on your website.",
    configHref: "/settings/chat",
    featureHref: "/inbox?channel=chat",
    defaultEnabled: true,
    surfaces: { pages: ["/chat", "/settings/chat"], api: ["/api/chat", "/api/widget"] },
  },
  {
    id: "leadfinder",
    name: "Lead Finder",
    category: "Sales",
    description:
      "Prospect for new business across the internet — search Google Maps/Places by trade + location, enrich with emails (website scan, Hunter.io, Companies House) and import as CRM contacts.",
    configHref: "/admin/plugins/leadfinder",
    featureHref: "/leads",
    defaultEnabled: false,
    surfaces: { pages: ["/leads", "/admin/plugins/leadfinder"], api: ["/api/leadfinder"] },
  },
  {
    id: "deals",
    name: "Deals & pipeline",
    category: "Sales",
    description:
      "Sales opportunities — the Deals list, kanban Pipeline and sales analytics (win rate, stage conversion).",
    featureHref: "/deals",
    defaultEnabled: true,
    surfaces: { pages: ["/deals", "/pipeline", "/analytics/sales"], api: ["/api/deals"] },
  },
  {
    id: "commerce",
    name: "Commerce analytics",
    category: "Analytics",
    description:
      "E-commerce analytics computed from imported order data — Products and Cohorts.",
    featureHref: "/products",
    defaultEnabled: true,
    requires: ["store"],
    surfaces: { pages: ["/products", "/cohorts"], api: ["/api/products"] },
  },
  {
    id: "automation",
    name: "Automation",
    category: "Marketing",
    description:
      "In-app campaign automation — triggers + sequenced steps the cron walks per customer, with approval-first sends. Powers the Automation section.",
    featureHref: "/automation",
    defaultEnabled: true,
    surfaces: { pages: ["/automation"], api: ["/api/automations"] },
  },
  {
    id: "campaigns",
    name: "Campaigns",
    category: "Marketing",
    description:
      "One-shot broadcasts to a segment over email, SMS or WhatsApp — scheduled or immediate, consent-checked per recipient at send time. Powers the Campaigns section.",
    featureHref: "/campaigns",
    defaultEnabled: false,
    surfaces: { pages: ["/campaigns"], api: ["/api/campaigns", "/api/cron/campaigns"] },
  },
  {
    id: "landing-pages",
    name: "Landing pages",
    category: "Marketing",
    description:
      "Build landing pages with a drag-and-drop editor, publish them at a public URL, and capture leads straight into your contacts. Powers the Landing pages section.",
    featureHref: "/landing-pages",
    defaultEnabled: false,
    surfaces: { pages: ["/landing-pages", "/p"], api: ["/api/landing-pages"] },
  },
  {
    id: "dynamic-newsletters",
    name: "Dynamic newsletters",
    category: "Marketing",
    description:
      "A \"Books for this reader\" block for campaign emails. You pick up to 12 books; each reader gets 3 they don't already own, topped up from best-sellers.",
    configHref: "/admin/plugins/dynamic-newsletters",
    featureHref: "/campaigns",
    defaultEnabled: false,
    requires: ["store"],
    surfaces: { pages: ["/admin/plugins/dynamic-newsletters"], api: ["/api/dynamic-newsletters"] },
  },
  // The five below shipped as ordinary always-on pages and were converted to
  // plugins afterwards, so every one defaults ON: a workspace that has never
  // opened the Plugins page must look exactly as it did the day before.
  {
    id: "winback",
    name: "Win-back",
    category: "Sales",
    description:
      "Lapsed accounts ranked by how likely they are to come back, with a one-click AI win-back email to edit and send. Powers the Win-back section.",
    featureHref: "/winback",
    defaultEnabled: true,
    requires: ["store"],
    surfaces: { pages: ["/winback"], api: [] },
  },
  {
    id: "notes",
    name: "Notes board",
    category: "Productivity",
    description:
      "One board of every note the team writes, plus the quick-note button in the header. Notes on a contact, deal or company stay available either way.",
    featureHref: "/notes",
    defaultEnabled: true,
    // /api/notes is deliberately NOT a surface: the contact, deal and company
    // note panels are core and read and write through it.
    surfaces: { pages: ["/notes"], api: [] },
  },
  {
    id: "companies",
    name: "Companies",
    category: "Sales",
    description:
      "Company accounts grouped from your contacts — the Companies list, each company's page, and company results in search.",
    featureHref: "/companies",
    defaultEnabled: true,
    surfaces: { pages: ["/companies"], api: ["/api/companies"] },
  },
  {
    id: "dedup",
    name: "Deduplication",
    category: "Data",
    description:
      "Find and merge duplicate contacts, and undo a merge that was a mistake. Powers the Deduplication page.",
    featureHref: "/contacts/duplicates",
    defaultEnabled: true,
    surfaces: { pages: ["/contacts/duplicates"], api: ["/api/customers/merge", "/api/customers/unmerge"] },
  },
  {
    id: "ai-insights",
    name: "AI Insights",
    category: "Analytics",
    description:
      "An AI-written overview of the store, and the \"explain this chart\" buttons on Analytics. The figures come from Analytics; the writing needs an AI key and hides itself without one.",
    featureHref: "/insights",
    defaultEnabled: true,
    requires: ["store"],
    // /api/playbook writes the advice card on the AI Insights page — its only
    // caller — so it is this plugin's backend too, not a core route.
    surfaces: { pages: ["/insights"], api: ["/api/insights", "/api/playbook"] },
  },
] as const satisfies readonly PluginMeta[];

/** The registry's own ids, as a union — so the readiness map below cannot omit one. */
export type PluginId = (typeof PLUGINS)[number]["id"];

export function getPlugin(id: string): PluginMeta | undefined {
  return PLUGINS.find((p) => p.id === id);
}

/**
 * On means: the plugin's own state (stored choice, else its default) AND every
 * plugin it `requires` resolving on, recursively. The registry has no cycles.
 */
function resolveEnabled(map: Record<string, boolean>, p: PluginMeta): boolean {
  const own = p.id in map ? map[p.id] : p.defaultEnabled;
  if (!own) return false;
  return (p.requires ?? []).every((rid) => {
    const r = getPlugin(rid);
    return r ? resolveEnabled(map, r) : false;
  });
}

/** Name of the first required plugin that resolves off, or null when none do. */
export function pluginBlockedBy(id: string, map: Record<string, boolean>): string | null {
  const p = getPlugin(id);
  for (const rid of p?.requires ?? []) {
    const r = getPlugin(rid);
    if (r && !resolveEnabled(map, r)) return r.name;
  }
  return null;
}

/** Is the Online store switched on? Store-shaped features gate on this. */
export async function isStoreOn(): Promise<boolean> {
  return isPluginEnabled("store");
}

export async function isPluginEnabled(id: string): Promise<boolean> {
  const p = getPlugin(id);
  if (!p) return false;
  return resolveEnabled(await pluginEnabledMap(), p);
}

/**
 * Route-handler guard: 403 JSON response when the plugin is off, else null.
 * `const off = await guardPlugin("stripe"); if (off) return off;`
 */
export async function guardPlugin(id: string): Promise<NextResponse | null> {
  if (await isPluginEnabled(id)) return null;
  const name = getPlugin(id)?.name ?? id;
  return NextResponse.json({ error: `The ${name} plugin is turned off.` }, { status: 403 });
}

/** Ids of all currently-enabled plugins — used to gate nav entries. */
export async function enabledPluginIds(): Promise<string[]> {
  const map = await pluginEnabledMap();
  return PLUGINS.filter((p) => resolveEnabled(map, p)).map((p) => p.id);
}

export interface PluginView extends PluginMeta {
  enabled: boolean;
  /** Name of the required plugin that is off (so this one is off too), else null. */
  blockedBy: string | null;
  configured: boolean;
  /** Short status detail, e.g. "Live" / "Test mode" for Stripe. */
  detail: string | null;
}

/** Everything the readiness checks below need, gathered once per page render. */
interface ConfigSnapshot {
  stripe: Awaited<ReturnType<typeof getStripeConfig>>;
  superPayments: Awaited<ReturnType<typeof getSuperConfig>>;
  leadFinder: Awaited<ReturnType<typeof getLeadFinderConfig>>;
  push: boolean;
  twilio: boolean;
  /** The publishable site key — shared by live chat and the tracking snippet. */
  siteKey: boolean;
  /** Any of Resend / SMTP / the one-click Google mailbox. */
  email: boolean;
  /** White-label domain if set, else APP_URL; "" when neither is. */
  publicBase: string;
  appUrl: string;
  /** The tracking snippet has actually reported from a browser. */
  snippetSeen: boolean;
  /** Which store is connected — one at a time (charter). */
  woo: boolean;
  medusa: boolean;
  /** Dynamic newsletters' shop link pattern ("" = not set). */
  shopLinkPattern: string;
}

type Readiness =
  /** Nothing to configure — the feature works the moment it is switched on. */
  | { needs: "nothing"; because: string }
  /** Needs credentials or a URL. `check` MUST be able to return false. */
  | { needs: "config"; check: (s: ConfigSnapshot) => { configured: boolean; detail: string | null } };

/**
 * Campaigns and Automation both dispatch through `@/lib/messaging`, so they ask
 * the same question: is there any channel that can actually deliver?
 *
 * Email must be the disjunction, not one leg of it — a workspace sending fine
 * over Resend would badge "not configured" if this tested SMTP alone, and vice
 * versa. `isEmailConfigured()` is the same disjunction `sendEmail()` itself
 * branches on, so the badge and the send path cannot disagree.
 */
function sendReadiness(s: ConfigSnapshot) {
  const channels = [s.email ? "Email" : null, s.twilio ? "SMS/WhatsApp" : null].filter(Boolean);
  return { configured: channels.length > 0, detail: channels.length ? channels.join(" + ") : null };
}

/**
 * READINESS PER PLUGIN — WHY THIS IS A KEYED MAP AND NOT A CHAIN OF `if`s.
 *
 * This started life as `let configured = true` with overrides for six of the
 * twelve plugins. The other six therefore badged themselves configured
 * unconditionally, and four of those six were not merely unconfigured but
 * unusable: Campaigns and Automation claimed readiness with no way to send
 * anything, Landing pages with no public URL to publish at, and Tracking with
 * no site key — without which `/api/track` answers 503 and nothing is ever
 * collected. A badge that cannot say "no" tells you nothing when it says "yes".
 *
 * Keyed by `PluginId`, so a plugin appended to PLUGINS without an entry here
 * fails the typecheck instead of quietly inheriting a green badge. Plugins with
 * genuinely nothing to configure must say so, and say why.
 */
const READINESS: Record<PluginId, Readiness> = {
  store: {
    needs: "config",
    check: (s) => ({
      configured: s.woo || s.medusa,
      detail: s.woo ? "WooCommerce" : s.medusa ? "Medusa" : null,
    }),
  },
  stripe: {
    needs: "config",
    check: (s) => ({
      configured: s.stripe.configured,
      detail: s.stripe.mode ? (s.stripe.mode === "live" ? "Live" : "Test mode") : null,
    }),
  },
  superpayments: {
    needs: "config",
    check: (s) => ({
      configured: s.superPayments.configured,
      detail: s.superPayments.mode ? (s.superPayments.mode === "live" ? "Live" : "Test mode") : null,
    }),
  },
  webpush: {
    needs: "config",
    check: (s) => ({ configured: s.push, detail: s.push ? "VAPID keys set" : null }),
  },
  tracking: {
    needs: "config",
    // Same publishable key as live chat, so the two report together. Having the
    // key is the configuration; whether the snippet is actually on the website
    // is the thing an admin really wants to know, so it goes in the detail.
    check: (s) => ({
      configured: s.siteKey,
      detail: !s.siteKey ? null : s.snippetSeen ? "Snippet live" : "Site key set — snippet not detected yet",
    }),
  },
  calls: {
    needs: "config",
    // Calls need Twilio credentials AND a public URL for the voice webhooks.
    check: (s) => ({
      configured: s.twilio && Boolean(s.appUrl),
      detail: s.twilio ? (s.appUrl ? "Twilio Voice" : "Needs APP_URL for webhooks") : null,
    }),
  },
  livechat: {
    needs: "config",
    check: (s) => ({ configured: s.siteKey, detail: s.siteKey ? "Widget key set" : null }),
  },
  leadfinder: {
    needs: "config",
    check: (s) => ({
      configured: s.leadFinder.configured,
      detail: s.leadFinder.configured
        ? [
            "Google Places",
            s.leadFinder.hunterApiKey ? "Hunter" : null,
            s.leadFinder.companiesHouseApiKey ? "Companies House" : null,
          ]
            .filter(Boolean)
            .join(" + ")
        : null,
    }),
  },
  deals: { needs: "nothing", because: "the pipeline is internal — no credentials, no external service" },
  commerce: { needs: "nothing", because: "computed from order data that is already synced" },
  automation: { needs: "config", check: sendReadiness },
  campaigns: { needs: "config", check: sendReadiness },
  "landing-pages": {
    needs: "config",
    // No per-plugin credential exists. The one real precondition is somewhere to
    // publish: with no public base URL the page's own link degrades to "/p/slug",
    // which is not a URL anyone can be sent.
    check: (s) => ({
      configured: Boolean(s.publicBase),
      detail: s.publicBase ? `Publishing at ${s.publicBase.replace(/^https?:\/\//, "")}` : null,
    }),
  },
  "dynamic-newsletters": {
    needs: "config",
    // Books come from the connected store's catalogue, so no store means no
    // books. A Medusa product has a handle but no page address: without the
    // shop link pattern every book would go out with no link and no button.
    check: (s) => {
      const store = s.woo || s.medusa;
      const configured = store && (!s.medusa || Boolean(s.shopLinkPattern));
      let detail: string | null = null;
      if (s.shopLinkPattern) {
        try {
          detail = `Links: ${new URL(s.shopLinkPattern.split("{handle}").join("x")).host}`;
        } catch {
          detail = null;
        }
      } else if (s.woo) detail = "Uses the store's product links";
      return { configured, detail };
    },
  },
  winback: { needs: "nothing", because: "ranked from customer data that is already here; the AI draft hides itself without a key" },
  notes: { needs: "nothing", because: "the board is internal — no credentials, no external service" },
  companies: { needs: "nothing", because: "grouped from the company field on contacts that are already here" },
  dedup: { needs: "nothing", because: "matching and merging run on the local contact records" },
  "ai-insights": {
    needs: "nothing",
    because: "the figures are computed from synced orders; the written narrative is graceful-off without an AI key",
  },
};

/** Full view for the Plugins admin page: metadata + enabled + configured + detail. */
export async function listPluginViews(): Promise<PluginView[]> {
  // Loaded here rather than at module scope: `@/lib/messaging` pulls in
  // nodemailer, and this module is imported by every route guard in the app.
  const [{ isEmailConfigured }, { hasTrackingSnippetTraffic }] = await Promise.all([
    import("@/lib/messaging"),
    import("@/lib/crm/tracking"),
  ]);
  const [map, stripe, superPayments, leadFinder, push, twilio, siteKey, email, publicBase, snippetSeen, woo, medusa, newsletters] =
    await Promise.all([
      pluginEnabledMap(),
      getStripeConfig(),
      getSuperConfig(),
      getLeadFinderConfig(),
      isPushConfigured(),
      isTwilioConfigured(),
      isChatConfigured(),
      isEmailConfigured(),
      publicBaseUrl(),
      hasTrackingSnippetTraffic(),
      isWooConfigured(),
      isMedusaConfigured(),
      getDynamicNewsletterSettings(),
    ]);
  const snap: ConfigSnapshot = {
    stripe,
    superPayments,
    leadFinder,
    push,
    twilio,
    siteKey,
    email,
    publicBase,
    appUrl: publicAppUrl(),
    snippetSeen,
    woo,
    medusa,
    shopLinkPattern: newsletters.shopLinkPattern,
  };
  return PLUGINS.map((p) => {
    const r = READINESS[p.id];
    const { configured, detail } =
      r.needs === "nothing" ? { configured: true, detail: null } : r.check(snap);
    return { ...p, enabled: resolveEnabled(map, p), blockedBy: pluginBlockedBy(p.id, map), configured, detail };
  });
}
