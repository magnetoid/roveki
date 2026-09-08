import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/pg-core";
import { money, ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Raw WooCommerce mirror                                              */
/* ------------------------------------------------------------------ */

export const wooCustomers = pgTable(
  "woo_customers",
  {
    ...projectScope(),
    id: integer().primaryKey(), // WooCommerce customer id
    email: text(),
    emailNormalized: text(),
    firstName: text(),
    lastName: text(),
    username: text(),
    isPayingCustomer: boolean(),
    ordersCount: integer(),
    totalSpent: money(),
    dateCreated: ts(),
    dateModified: ts(),
    raw: jsonb(),
    syncedAt: ts().defaultNow(),
  },
  (t) => [index().on(t.emailNormalized), index().on(t.dateModified)],
);

export const wooProducts = pgTable(
  "woo_products",
  {
    ...projectScope(),
    id: integer().primaryKey(),
    name: text(),
    slug: text(),
    sku: text(),
    brand: text(),
    type: text(),
    status: text(),
    price: money(),
    regularPrice: money(),
    totalSales: integer(),
    dateCreated: ts(),
    dateModified: ts(),
    raw: jsonb(),
    syncedAt: ts().defaultNow(),
  },
  (t) => [index().on(t.dateModified), index().on(t.sku)],
);

export const wooCategories = pgTable("woo_categories", {
  ...projectScope(),
  id: integer().primaryKey(),
  name: text(),
  slug: text(),
  parent: integer(),
  count: integer(),
  raw: jsonb(),
});

export const wooProductCategories = pgTable(
  "woo_product_categories",
  {
    ...projectScope(),
    productId: integer().notNull(),
    categoryId: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.categoryId] }),
    index().on(t.categoryId),
  ],
);

export const wooOrders = pgTable(
  "woo_orders",
  {
    ...projectScope(),
    id: integer().primaryKey(),
    number: text(),
    status: text(),
    currency: text(),
    total: money(),
    totalTax: money(),
    discountTotal: money(),
    customerId: integer(),
    email: text(),
    emailNormalized: text(),
    firstName: text(),
    lastName: text(),
    dateCreated: ts(),
    datePaid: ts(),
    dateCompleted: ts(),
    dateModified: ts(),
    itemsCount: integer(),
    // Order detail fields (captured by the order-details sync/backfill, §4/§15/§16).
    shippingTotal: money(),
    shippingMethod: text(),
    paymentMethod: text(),
    couponCodes: jsonb(), // string[] of coupon codes used
    refundedTotal: money(), // sum of refund amounts (positive)
    refundedAt: ts(),
    createdVia: text(), // sales channel: checkout | rest-api | admin | …
    shipping: jsonb(), // shipping address object (company, address, city, postcode, country)
    raw: jsonb(),
    syncedAt: ts().defaultNow(),
  },
  (t) => [
    index().on(t.emailNormalized),
    index().on(t.customerId),
    index().on(t.status),
    index().on(t.dateCreated),
    index().on(t.dateModified),
    index().on(t.datePaid),
  ],
);

export const wooOrderItems = pgTable(
  "woo_order_items",
  {
    ...projectScope(),
    id: integer().primaryKey(), // globally-unique WooCommerce order item id
    orderId: integer().notNull(),
    productId: integer(),
    variationId: integer(),
    name: text(),
    sku: text(),
    quantity: integer(),
    subtotal: money(),
    total: money(),
  },
  (t) => [index().on(t.orderId), index().on(t.productId)],
);

/**
 * What the shop told us happened, kept.
 *
 * Until now an event was USED and then discarded: `order.paid` arrived, we
 * pulled that order, updated the mirror, and the fact that it happened was gone.
 * That is enough to keep figures right and nothing else — there was no activity
 * stream, nothing on a customer's timeline, and nothing to count.
 *
 * `deliveryId` UNIQUE is the load-bearing part. Since v0.5.213 the plugin
 * RETRIES, and the existing de-duplication is per-instance and best-effort — it
 * is only safe because a repeated pull is idempotent. Writing a row per event
 * ends that: one retried delivery would become three timeline entries, later
 * three automation firings, and three identical emails to one customer. So the
 * guard has to live in the database, not in memory.
 *
 * Plugins older than 1.15.0 send no delivery id, so the column is null and many
 * nulls coexist in a unique index. Those record without the guard, which is
 * right — the old plugin doesn't retry either.
 */
export const storeEvents = pgTable(
  "store_events",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    /** The plugin's per-delivery uuid. Null for pre-1.15.0 plugins. */
    deliveryId: text(),
    /** "order.paid", "customer.created", … — the CRM routes order.* by prefix. */
    event: text().notNull(),
    /** WooCommerce order id or customer id, depending on the event. */
    entityId: integer().notNull(),
    /** Resolved contact (normalised email). Null for guests and for events we
     *  can't attribute — a timeline entry we can't place is still worth counting. */
    customerKey: text(),
    occurredAt: ts().defaultNow(),
    /**
     * A little context so a timeline reads without re-querying every order.
     *
     * DISPLAY ONLY, and filled from the AUTHORITATIVE record we just pulled —
     * never from the pushed payload (ADR 0007: push the trigger, pull the
     * truth). Nothing that computes money may read this; revenue comes from
     * woo_orders, which is the row that gets corrected when a store changes.
     */
    meta: jsonb(),
  },
  (t) => [
    // The contact timeline: newest first for one person.
    index().on(t.customerKey, t.occurredAt),
    // Statistics: "how many refunds this month".
    index().on(t.event, t.occurredAt),
    // Retention purge scans by age alone.
    index().on(t.occurredAt),
    uniqueIndex().on(t.deliveryId),
  ],
);

export type StoreEvent = typeof storeEvents.$inferSelect;
export type WooOrder = typeof wooOrders.$inferSelect;
export type WooProduct = typeof wooProducts.$inferSelect;
