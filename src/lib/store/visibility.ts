/**
 * What the "Online store" switch hides. Pure and client-safe: it imports only
 * constants, so client components and server pages can share one list.
 *
 * Hiding is presentation only. Saved column choices, segment rules and
 * automations that mention these keys are never rewritten — they come back
 * when the store is switched on again.
 */
import { DEFAULT_CONTACT_COLUMN_KEYS } from "@/lib/crm/preferences-constants";

/** Contacts-table columns that only mean something with a store behind them. */
export const STORE_CONTACT_COLUMNS: ReadonlySet<string> = new Set([
  "lifecycle", "band", "spent", "orders", "recency", "nextOrder", "clv", "churn", "rfm", "health", "reorder",
]);

/** The contacts columns a list opens on, with no saved choice, while the store is off. */
export const NO_STORE_CONTACT_DEFAULT_KEYS = ["name", "pipeline", "lastContact", "call"] as const;

export const STORE_COMPANY_COLUMNS: ReadonlySet<string> = new Set(["orders", "spent", "lastOrder"]);

export const STORE_SEGMENT_FIELDS: ReadonlySet<string> = new Set([
  "rfmSegment", "lifecycleStage", "frequencyBand", "reorderStatus", "totalSpent", "clv", "ordersCount",
  "frequency365", "recencyDays", "aov", "daysUntilDue", "healthStatus", "reorderConfidence", "churnRisk",
  "predictedClv", "healthScore", "boughtProduct", "notBoughtProduct", "timesBoughtProduct", "spentInLastDays",
]);

/** Email personalisation tokens drawn from order data. */
export const STORE_MERGE_FIELDS: ReadonlySet<string> = new Set(["days_since_order"]);

export const STORE_AUTOMATION_EVENTS: ReadonlySet<string> = new Set(["reorder_due", "lifecycle_change"]);

export const STORE_AUTOMATION_CONDITIONS: ReadonlySet<string> = new Set([
  "lifecycleStage", "rfmSegment", "reorderStatus", "frequencyBand", "totalSpent", "recencyDays", "ordersCount",
]);

export const STORE_AUTOMATION_RECIPES: ReadonlySet<string> = new Set([
  "reorder_reminder", "post_first_order", "vip_thankyou",
]);

/** Drop store-only items while the store is off; a no-op copy while it is on. */
export function withoutStore<T>(
  items: readonly T[],
  keyOf: (t: T) => string,
  storeKeys: ReadonlySet<string>,
  storeOn: boolean,
): T[] {
  return storeOn ? [...items] : items.filter((t) => !storeKeys.has(keyOf(t)));
}

/** The contact columns to show: the saved choice (or the default for the
 *  current store state) minus store columns while the store is off. Never
 *  mutates `saved`. */
export function visibleContactColumns(saved: readonly string[] | undefined, storeOn: boolean): string[] {
  const base = saved ?? (storeOn ? DEFAULT_CONTACT_COLUMN_KEYS : NO_STORE_CONTACT_DEFAULT_KEYS);
  return withoutStore(base, (k) => k, STORE_CONTACT_COLUMNS, storeOn);
}

/** The sort the contacts list actually uses. With the store on: what was asked,
 *  defaulting to spend (high to low). With it off every sort the list offers
 *  except last contact ranks by store data, so the default is last contact,
 *  most recent first, and an explicit store sort falls back to it. */
export function effectiveContactSort(
  sort: string | undefined,
  dir: string | undefined,
  storeOn: boolean,
): { sort: string; dir: "asc" | "desc" } {
  if (storeOn) return { sort: sort ?? "totalSpent", dir: dir === "asc" ? "asc" : "desc" };
  if (sort === "last_contacted") return { sort, dir: dir === "asc" ? "asc" : "desc" };
  return { sort: "last_contacted", dir: "desc" };
}
