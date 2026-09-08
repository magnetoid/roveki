import {
  pgTable,
  integer,
  text,
  jsonb,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { InvoiceLineItem, InvoiceStatus } from "@/lib/stripe/types";
import { money, ts, projectScope } from "./_core";

/** Stripe-backed customer invoices. Stripe is the initial payment processor;
 * this row mirrors the Stripe invoice for listing + status, and a draft can be
 * created locally before Stripe is connected (graceful-off). Amounts are stored
 * in major currency units (numeric), converted to Stripe minor units at the
 * API boundary. */
export const invoices = pgTable(
  "invoices",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    dealId: integer(), // the deal this invoice belongs to (invoices are raised from a deal)
    customerKey: text(), // CRM customer (normalized email); null for ad-hoc billing
    email: text().notNull(), // billing email (Stripe customer email)
    name: text(), // billing name / clinic
    provider: text().notNull().default("stripe"), // initial payment processor
    stripeInvoiceId: text(),
    stripeCustomerId: text(),
    number: text(), // invoice number, assigned by Stripe on finalize
    status: text().$type<InvoiceStatus>().notNull().default("draft"),
    currency: text().notNull().default("gbp"),
    lineItems: jsonb().$type<InvoiceLineItem[]>().notNull().default([]),
    subtotal: money().notNull().default("0"),
    tax: money(),
    total: money().notNull().default("0"),
    amountPaid: money().notNull().default("0"),
    memo: text(), // note shown on the invoice
    hostedInvoiceUrl: text(), // Stripe-hosted payment page
    invoicePdf: text(), // Stripe PDF link
    dueDate: ts(),
    createdBy: integer(),
    finalizedAt: ts(),
    paidAt: ts(),
    voidedAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("invoices_customer_idx").on(t.customerKey),
    index("invoices_status_idx").on(t.status),
    uniqueIndex("invoices_stripe_id_uq").on(t.stripeInvoiceId),
  ],
);

/** Payment links (Super Payments plugin). A shareable hosted-payment URL raised
 * from a deal; a webhook flips it to paid. Kept separate from Stripe invoices —
 * Super Payments issues links, not invoices. */
export const paymentLinks = pgTable(
  "payment_links",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    provider: text().notNull().default("superpayments"),
    dealId: integer(), // the deal this link was raised from
    customerKey: text(),
    email: text(),
    description: text(),
    amountMinor: integer().notNull(), // minor units (pence)
    currency: text().notNull().default("gbp"),
    status: text().notNull().default("unpaid"), // unpaid | paid | failed | expired | cancelled
    url: text(), // the shareable pay.superpayments.com link
    externalReference: text(), // our reference sent to the provider
    providerLinkId: text(), // Super Payments payment-link id (UUID)
    providerPaymentId: text(), // paymentId from the webhook (maps events back)
    paidAt: ts(),
    createdBy: integer(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("payment_links_deal_idx").on(t.dealId),
    index("payment_links_customer_idx").on(t.customerKey),
    index("payment_links_status_idx").on(t.status),
    uniqueIndex("payment_links_provider_link_uq").on(t.providerLinkId),
  ],
);

/** Per-product cost of goods (§16), imported by CSV. Kept separate from
 * woo_products so the product sync can't overwrite it. Enables margin/profit. */
export const productCost = pgTable("product_cost", {
  ...projectScope(),
  productId: integer().primaryKey(),
  cost: money(),
  updatedBy: integer(),
  updatedAt: ts().defaultNow(),
});

export type Invoice = typeof invoices.$inferSelect;
export type PaymentLink = typeof paymentLinks.$inferSelect;
export type ProductCost = typeof productCost.$inferSelect;
