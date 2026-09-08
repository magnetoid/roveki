import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { money, ts, projectScope } from "./_core";

export const omnisendPushLog = pgTable(
  "omnisend_push_log",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    segmentId: integer(),
    segmentSlug: text(),
    action: text(), // sync | reconcile | event | dry_run
    dryRun: boolean().notNull().default(false),
    contactsMatched: integer().notNull().default(0),
    contactsMissing: integer().notNull().default(0),
    tagsAdded: integer().notNull().default(0),
    tagsRemoved: integer().notNull().default(0),
    propertiesUpdated: integer().notNull().default(0),
    eventsSent: integer().notNull().default(0),
    status: text().notNull().default("success"),
    error: text(),
    details: jsonb(),
    createdAt: ts().defaultNow(),
  },
  (t) => [index().on(t.createdAt), index().on(t.segmentId)],
);

/** Which Omnisend contacts we have tagged for each segment (enables reconcile). */
export const omnisendPushState = pgTable(
  "omnisend_push_state",
  {
    ...projectScope(),
    segmentId: integer().notNull(),
    customerKey: text().notNull(),
    contactId: text(),
    pushedAt: ts().defaultNow(),
    // sha256 of the last-pushed payload (tag + name + custom properties). Lets a
    // scheduled property-refresh skip members whose values are unchanged instead
    // of re-POSTing every member on every run (which blew the cron budget).
    propsHash: text(),
  },
  (t) => [
    primaryKey({ columns: [t.segmentId, t.customerKey] }),
    index().on(t.customerKey),
  ],
);

/** Per-contact email-marketing enrichment pulled (read-only) from Omnisend (§7).
 * Keyed by normalized email = customer_metrics.customer_key, so it joins straight
 * onto a customer. Refreshed by enrichFromOmnisend(). */
export const omnisendContacts = pgTable(
  "omnisend_contacts",
  {
    ...projectScope(),
    customerKey: text().primaryKey(), // normalized email
    contactId: text(),
    status: text(), // subscribed | unsubscribed | nonSubscribed
    emailStatus: text(), // channels.email.status
    consentAt: ts(), // channels.email.statusDate — when they (un)subscribed
    tags: jsonb().$type<string[]>(),
    segmentsCount: integer(),
    segmentIds: jsonb().$type<string[]>(),
    omnisendCreatedAt: ts(), // joined the marketing list
    omnisendUpdatedAt: ts(), // last Omnisend activity
    phone: text(),
    city: text(),
    country: text(),
    postalCode: text(),
    customProperties: jsonb(),
    syncedAt: ts().defaultNow(),
  },
  (t) => [index("omnisend_contacts_status_idx").on(t.status)],
);

/** Account-level Omnisend campaign stats (§7). Omnisend's public API exposes
 * campaign aggregates only — NOT per-contact opens/clicks — so this table is
 * account-wide and is never joined to a customer. Refreshed by syncCampaigns(). */
export const omnisendCampaigns = pgTable(
  "omnisend_campaigns",
  {
    ...projectScope(),
    id: text().primaryKey(), // Omnisend campaign ID
    name: text(),
    type: text(), // email | sms | push | …
    status: text(), // draft | scheduled | sending | sent | …
    sendDate: ts(),
    sent: integer(),
    opened: integer(),
    clicked: integer(),
    revenue: money(), // numeric(14,4) — returns as STRING
    syncedAt: ts().defaultNow(),
  },
  (t) => [
    index("omnisend_campaigns_send_date_idx").on(t.sendDate),
    index("omnisend_campaigns_status_idx").on(t.status),
  ],
);

export type OmnisendCampaign = typeof omnisendCampaigns.$inferSelect;
export type OmnisendPushLog = typeof omnisendPushLog.$inferSelect;
export type OmnisendContact = typeof omnisendContacts.$inferSelect;
