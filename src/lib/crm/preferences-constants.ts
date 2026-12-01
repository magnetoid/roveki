/**
 * Per-user preference VALUES — the shapes and option lists, with no database.
 *
 * These live apart from preferences.ts because both sides of the wire need them:
 * the server reads and validates them, and the pickers in the browser offer them
 * as choices. Kept beside `getDb()`, three client components importing nothing
 * but a list of column keys pulled the entire database layer into the browser
 * bundle — PGlite (an embedded Postgres compiled to WebAssembly), the Neon
 * driver, Drizzle and all 18 schema files — on /contacts, /companies and
 * /settings/appearance.
 *
 * So the rule this file exists to enforce: nothing here may import anything.
 * Pure data and types only.
 */

/**
 * One saved view on the contacts list: a name and the query string that
 * reproduces it.
 *
 * Stored in the user's preferences blob rather than a table on purpose. A saved
 * view is a bookmark, not a record — nothing else joins to it, it is private to
 * one person, and it is worth exactly as much as the URL it holds. `users.preferences`
 * is already a jsonb blob with a partial-update API, so this needs no migration
 * and no new access rules.
 */
export interface ContactView {
  /** Stable id so a rename or a delete can address one view. */
  id: string;
  name: string;
  /** The search string WITHOUT a leading "?" and without `page`. */
  query: string;
}

/** Caps on the saved-view list — a bookmark bar, not a storage system. Enforced
 *  server-side in the preferences route, which is the only writer. */
export const MAX_CONTACT_VIEWS = 8;
export const MAX_CONTACT_VIEW_NAME = 60;
export const MAX_CONTACT_VIEW_QUERY = 500;

export interface UserPreferences {
  receiveDigest?: boolean; // email me the daily task/reorder digest
  defaultChannel?: string; // default reply channel: email | sms | whatsapp | telegram
  density?: string; // comfortable | compact — applied as [data-density] on <html>
  // Chat / notification preferences (surfaced in the avatar → Quick settings popup)
  chatAvailability?: string; // online | away — presence shown on the top-bar avatar
  chatAutoAssign?: boolean; // claim a website chat for me when I reply to it
  notifySound?: boolean; // play a sound when a new notification arrives
  notifyToast?: boolean; // pop a toast when a new notification arrives
  // Browser/OS push. Account-level master switch, checked in notify() before it
  // fans out to this user's subscribed devices — turning it off pauses browser
  // notifications everywhere without un-subscribing each device. Default on; the
  // per-device permission still lives in staff_push_subscriptions (PushOptIn).
  webPushEnabled?: boolean;
  // Appearance — applied as [data-font] / [data-text-size] on <html>, SSR-set (no flash).
  fontChoice?: string; // figtree (default) | inter | lato | montserrat | system …
  textSize?: string; // sm | md | lg
  // Calling — the operator's own phone for click-to-call (your phone rings first).
  // Kept per-user server-side so it follows you across devices, not just localStorage.
  operatorPhone?: string;
  // Contacts table — which columns this user shows (keys from CONTACT_COLUMN_KEYS).
  // Undefined = show all (the default); "name" is always shown regardless.
  contactColumns?: string[];
  // Companies table — same idea (keys from COMPANY_COLUMN_KEYS); "company" is
  // always shown regardless.
  companyColumns?: string[];
  // Contacts list — this user's own saved views, shown as chips beside the
  // built-in ones. Undefined = none saved yet.
  contactViews?: ContactView[];
  // Note: theme (light/dark/system) is intentionally NOT stored here — next-themes
  // owns it per-device (its own localStorage), so it never round-trips the server.
}

/** Canonical contacts-table column keys, in display order. "name" is mandatory
 * (always shown); the rest are user-toggleable via the Columns picker. Shared by
 * the picker UI and the preferences API validator. */
export const CONTACT_COLUMN_KEYS = [
  "name", "pipeline", "call", "orders", "spent", "clv", "churn", "rfm", "lifecycle",
  "health", "recency", "lastContact", "band", "nextOrder", "reorder",
] as const;

/** What a user sees before they have touched the Columns drawer: the set the
 * design settled on, in its order. Showing every column "so nothing is hidden"
 * hid everything — a row was too wide to read, and the columns that answer the
 * page's question (is this account due, and what is it worth) sat past the fold.
 * Everything else is one tick away in the drawer. */
export const DEFAULT_CONTACT_COLUMN_KEYS = ["name", "lifecycle", "band", "spent", "orders", "recency", "nextOrder"];

/** Companies-table column keys, in display order. "company" is mandatory. */
export const COMPANY_COLUMN_KEYS = ["company", "contacts", "orders", "spent", "lastOrder"] as const;

export const DENSITIES = ["comfortable", "compact"] as const;
export const CHAT_AVAILABILITY = ["online", "away"] as const;
export const CHANNELS = ["email", "sms", "whatsapp", "telegram"] as const;
/** Selectable UI typefaces (self-hosted Google fonts + system). Keys match the
 * next/font vars in layout.tsx and the `html[data-font=…]` rules in globals.css.
 * `label` is shown in the Appearance picker. */
export const FONT_OPTIONS = [
  { value: "figtree", label: "Figtree" },
  { value: "montserrat", label: "Montserrat" },
  { value: "inter", label: "Inter" },
  { value: "poppins", label: "Poppins" },
  { value: "roboto", label: "Roboto" },
  { value: "open-sans", label: "Open Sans" },
  { value: "lato", label: "Lato" },
  { value: "nunito", label: "Nunito" },
  { value: "work-sans", label: "Work Sans" },
  { value: "manrope", label: "Manrope" },
  { value: "dm-sans", label: "DM Sans" },
  { value: "jakarta", label: "Plus Jakarta Sans" },
  { value: "system", label: "System default" },
] as const;

export const FONTS = FONT_OPTIONS.map((f) => f.value) as unknown as readonly string[];
export const TEXT_SIZES = ["sm", "md", "lg"] as const;

export const DEFAULT_PREFERENCES: UserPreferences = {
  receiveDigest: true,
  defaultChannel: "email",
  density: "comfortable",
  fontChoice: "figtree",
  textSize: "md",
  chatAvailability: "online",
  chatAutoAssign: false,
  notifySound: false,
  notifyToast: true,
  webPushEnabled: true,
};
