import { pgTable, integer, text, serial, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { money, ts, projectScope } from "./_core";

/**
 * Order drafts / quotes — a CRM-side order assembled before it becomes a real
 * WooCommerce order (piece 2 of the orders program; spec 2026-07-28). A draft
 * holds line items + an optional customer/deal link and a coupon to pass through;
 * "Send payment link" (piece 2b) creates a native pending Woo order and stamps
 * `wooOrderId`/`payUrl` here. Charter-safe on its own: nothing here writes to the
 * store — the store-write channel is a separate, opt-in phase.
 */
export const orderDrafts = pgTable(
  "order_drafts",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(), // contact identity = normalized email (nullable)
    companyName: text(), // attaches to a company by name (nullable)
    dealId: integer(), // optional link to a deal (mirrors invoices.dealId)
    status: text().notNull().default("draft"), // draft | sent | paid | cancelled | expired
    currency: text(),
    couponCode: text(), // optional WooCommerce coupon, applied at order creation
    // Delivery. The store never rates shipping for a CRM-created order (a REST
    // request has no cart), so the quote carries an explicit line the operator
    // picked from the store's own configured rates — label + amount, relayed
    // verbatim onto the order. Null label = no delivery charge.
    shippingLabel: text(),
    shippingAmount: money(),
    // Customer address as {billing, shipping} — passed to the order so tax is
    // computed against the customer, not the store's base address.
    shippingAddress: jsonb(),
    note: text(), // internal note (not sent to the customer)
    customerNote: text(), // note carried onto the created order
    wooOrderId: integer(), // set once the pending Woo order is created (the link)
    payUrl: text(), // customer-facing pay-for-order URL, once created
    sentAt: ts(),
    ownerId: integer(),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("order_drafts_status_idx").on(t.status),
    index("order_drafts_customer_idx").on(t.customerKey),
    index("order_drafts_deal_idx").on(t.dealId),
    // Partial UNIQUE: at most one draft may link to a given store order. The
    // atomic send-claim already makes create at-most-once per draft; this is the
    // belt-and-suspenders invariant against ever pointing two drafts at one order
    // (ADR 0026). Also serves as the wooOrderId lookup index (non-null rows).
    uniqueIndex("order_drafts_woo_order_uniq").on(t.wooOrderId).where(sql`${t.wooOrderId} is not null`),
  ],
);

export const orderDraftItems = pgTable(
  "order_draft_items",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    draftId: integer().notNull(),
    productId: integer(), // → woo_products.id (nullable — free line allowed)
    variationId: integer(),
    name: text(), // denormalized snapshot (Woo mirror is re-syncable)
    sku: text(),
    quantity: integer().notNull().default(1),
    unitAmount: money(), // per-unit price, numeric(14,4)
  },
  (t) => [index("order_draft_items_draft_idx").on(t.draftId)],
);

export type OrderDraft = typeof orderDrafts.$inferSelect;
export type OrderDraftItem = typeof orderDraftItems.$inferSelect;
