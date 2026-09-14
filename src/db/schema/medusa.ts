import { pgTable, integer, text, serial, index, uniqueIndex } from "drizzle-orm/pg-core";
import { ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Medusa identity map                                                 */
/* ------------------------------------------------------------------ */

/**
 * Medusa identifies everything with a ULID string (`order_01J8Z…`); the store
 * mirror the whole CRM reads is keyed by integer. This table is the bridge, and
 * it is the only new table a Medusa store needs — orders, customers, products
 * and line items all land in the same `woo_*` mirror WooCommerce writes, so
 * every screen, metric, segment and export works on a Medusa store unchanged.
 *
 * The mapping is a TABLE and not a hash of the string for one reason: a 32-bit
 * hash over a hundred thousand orders collides with near-certainty (birthday
 * bound), and a collision here silently merges two customers' orders. A row per
 * id costs a lookup and cannot collide.
 *
 * `localId` comes from one sequence shared by every kind, so an order id and a
 * product id are never the same number. That is not required — they live in
 * different tables — but it makes a stray id in a log unambiguous.
 *
 * Charter note: one store connects at a time (single-tenant, one connected
 * store), so these ids never have to coexist with WooCommerce's own.
 */
export const medusaIdMap = pgTable(
  "medusa_id_map",
  {
    ...projectScope(),
    localId: serial().primaryKey(),
    /** order | customer | product | order_item | category */
    kind: text().notNull(),
    /** The Medusa id exactly as the API returned it. */
    externalId: text().notNull(),
    createdAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.kind, t.externalId), index().on(t.kind)],
);

/**
 * Per-entity sync checkpoints for Medusa, separate from `sync_state` so a store
 * swap cannot leave one source resuming from the other's watermark.
 */
export const medusaSyncState = pgTable(
  "medusa_sync_state",
  {
    ...projectScope(),
    entity: text().primaryKey(),
    lastSyncedAt: ts(),
    lastCursor: text(),
    lastCount: integer(),
    updatedAt: ts().defaultNow(),
  },
);
