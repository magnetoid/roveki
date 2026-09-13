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
/* CRM system-of-record (NEVER truncated by recompute)                */
/* ------------------------------------------------------------------ */

/** Account ownership — assigned salesperson per customer (§3, §21). Keyed by
 * normalized email so it joins customer_metrics without being truncated. */
export const customerOwnership = pgTable("customer_ownership", {
  ...projectScope(),
  customerKey: text().primaryKey(),
  assignedUserId: integer(),
  updatedBy: integer(),
  updatedAt: ts().defaultNow(),
});

/** Editable CRM attributes per customer (§3): customer type, WhatsApp, manual
 * status override. Keyed by normalized email; never truncated. */
export const customerProfile = pgTable("customer_profile", {
  ...projectScope(),
  customerKey: text().primaryKey(),
  customerType: text(), // clinic | prescriber | nurse | doctor | wholesale | academy | distributor | other
  whatsapp: text(),
  accountStatusOverride: text(),
  pipelineStage: text(), // §14 sales-pipeline stage set directly on the contact (DEAL_STAGES value); null = unset
  agreedPricing: text(), // §23 discount control — agreed pricing / discount terms
  updatedBy: integer(),
  updatedAt: ts().defaultNow(),
});

/** Contact details (phone, clinic=company, address) recovered from WooCommerce
 * order billing (§3, §4). Latest order's billing wins (source_date). Keyed by
 * normalized email. */
export const customerContact = pgTable("customer_contact", {
  ...projectScope(),
  customerKey: text().primaryKey(),
  name: text(),
  phone: text(),
  company: text(), // clinic / business name
  address1: text(),
  address2: text(),
  city: text(),
  state: text(),
  postcode: text(),
  country: text(),
  sourceDate: ts(), // order date the billing came from; latest wins
  /** Field names a HUMAN set here (e.g. {"phone","company"}).
   *
   * The Woo billing upsert takes the latest order's values, so a corrected phone
   * number was silently overwritten by the next order re-import carrying the old
   * typo — the edit looked saved, the audit log recorded it, and minutes later it
   * was gone. Anything listed here is left alone by the sync; the store still
   * fills and updates every other field. */
  manualFields: text().array(),
  updatedAt: ts().defaultNow(),
});

/** Dated notes (§8): typed, pinnable, optional follow-up + private flag. Attach to
 * any entity — a contact (customerKey), a deal or company (entityType+entityId), or
 * nothing (standalone). customerKey stays populated for contact notes so the contact
 * panel + calendar follow-ups keep working unchanged. */
export const notes = pgTable(
  "notes",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(), // contact key when attached to a contact; null otherwise
    entityType: text(), // contact | deal | company | null (standalone)
    entityId: text(), // customerKey (contact) | deal id | company name | null
    authorId: integer().notNull(),
    type: text().notNull().default("note"),
    body: text().notNull(),
    pinned: boolean().notNull().default(false),
    isPrivate: boolean().notNull().default(false), // personal (author + admin only) vs shared
    followUpAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("notes_customer_idx").on(t.customerKey),
    index("notes_entity_idx").on(t.entityType, t.entityId),
  ],
);

/** Tasks / reminders (§9): callbacks, follow-ups, meetings, etc. Status open |
 * completed | cancelled; "overdue" is derived (open + dueAt in the past). */
export const tasks = pgTable(
  "tasks",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(),
    title: text().notNull(),
    type: text().notNull().default("follow_up"),
    priority: text().notNull().default("normal"),
    status: text().notNull().default("open"),
    /** Who made this: manual | auto | automation | google. Origin used to be
     * inferrable only from `body LIKE 'Auto-created:%'`, which is not something
     * a bulk operation should be trusted to key on — retiring a generated
     * backlog must never touch a task a person wrote. */
    source: text().notNull().default("manual"),
    /** Ranking score for the generated worklist (null for everything else).
     * Money at risk, in GBP: predicted value × churn risk. Kept so the list can
     * be ordered by what it is worth rather than by due date, and so the number
     * behind a task's position can be shown and checked by hand. */
    score: money(),
    dueAt: ts(),
    assignedUserId: integer(),
    /** Team members watching this task — notified when it's completed. */
    watchers: jsonb().$type<number[]>().default([]),
    createdBy: integer().notNull(),
    body: text(),
    completedAt: ts(),
    /** Google Tasks id this task is mirrored to (when the owner has Tasks sync on). */
    googleTaskId: text(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("tasks_customer_idx").on(t.customerKey),
    index("tasks_assigned_idx").on(t.assignedUserId),
    index("tasks_status_idx").on(t.status),
    // The worklist reconciler reads open tasks by source on every run.
    index("tasks_source_status_idx").on(t.source, t.status),
    // Unique so a Google task maps to at most one CRM task — the sync relies on
    // this for idempotency (onConflictDoNothing). NULLs are distinct in Postgres,
    // so the many unlinked tasks are unaffected.
    uniqueIndex("tasks_google_idx").on(t.googleTaskId),
  ],
);

/** Typed complaints (§15, §4): logged customer issues, distinct from the
 * order-derived "issues" shown in the complaints panel. Status open | resolved
 * | dismissed (default open). orderId is the optional WooCommerce order it
 * relates to. Categories live in src/lib/crm/constants.ts (COMPLAINT_CATEGORY_VALUES). */
export const complaints = pgTable(
  "complaints",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    orderId: integer(),
    category: text().notNull().default("other"),
    severity: text().notNull().default("medium"),
    body: text().notNull(),
    status: text().notNull().default("open"),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("complaints_customer_idx").on(t.customerKey),
    index("complaints_category_idx").on(t.category),
  ],
);

/** Manual tags on a customer (§13). Composite PK prevents duplicates; tag is
 * indexed for filtering and for building tag-based segments. */
export const customerTags = pgTable(
  "customer_tags",
  {
    ...projectScope(),
    customerKey: text().notNull(),
    tag: text().notNull(),
    createdBy: integer(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.customerKey, t.tag] }),
    index("customer_tags_tag_idx").on(t.tag),
  ],
);

/** Customer documents/attachments (§18). Files live on the storage volume; this is
 * the metadata + URL. Keyed by normalized email. */
export const documents = pgTable(
  "documents",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    filename: text().notNull(),
    url: text().notNull(),
    pathname: text(), // blob pathname, for deletion
    size: integer(),
    contentType: text(),
    type: text(), // §18 document type: certificate | training_eligibility | prescriber | clinic | distributor_agreement | nda | business_plan | registration | pricing_agreement | quote | other
    uploadedBy: integer(),
    createdAt: ts().defaultNow(),
  },
  (t) => [index("documents_customer_idx").on(t.customerKey)],
);

/** Sample tracking (§23) — which products were sent as samples, when, and
 * whether they converted to a later order. */
export const customerSamples = pgTable(
  "customer_samples",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    product: text().notNull(),
    sentAt: ts(),
    sentBy: integer(),
    converted: boolean().notNull().default(false),
    convertedAt: ts(),
    note: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [index("customer_samples_customer_idx").on(t.customerKey)],
);

/** Training tracking (§23) — completed product training and which restricted
 * products the contact is therefore allowed to buy. */
export const customerTraining = pgTable(
  "customer_training",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    course: text().notNull(),
    completedAt: ts(),
    allowedProducts: text(), // comma-separated product/brand names they're cleared for
    note: text(),
    createdBy: integer(),
    createdAt: ts().defaultNow(),
  },
  (t) => [index("customer_training_customer_idx").on(t.customerKey)],
);

/** Merge redirects: after merging duplicate contacts the losing key lands here
 * so old links/imports can resolve to the surviving contact. */
export const customerAliases = pgTable("customer_aliases", {
  ...projectScope(),
  oldKey: text().primaryKey(),
  newKey: text().notNull(),
  mergedBy: integer(),
  mergedAt: ts().defaultNow(),
});

/** Canonical company spellings: `normalized` is normalizeCompanyName() of any
 * variant; every synced contact whose billing company normalizes to it gets the
 * `canonical` display spelling. This is what makes a company rename persist —
 * order billing keeps re-importing old spellings forever. */
export const companyCanonical = pgTable(
  "company_canonical",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    normalized: text().notNull(),
    canonical: text().notNull(),
    createdBy: integer(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("company_canonical_unique").on(t.projectId, t.normalized)],
);

export const deals = pgTable(
  "deals",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(),
    companyName: text(), // attaches the deal to a company (derived Companies page, by name)
    title: text().notNull(),
    stage: text().notNull().default("lead"),
    value: money(), // estimated opportunity value (ex-VAT)
    productsInterest: text(),
    competitor: text(),
    expectedCloseAt: ts(),
    reasonLost: text(),
    ownerId: integer(),
    createdBy: integer().notNull(),
    closedAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("deals_stage_idx").on(t.stage),
    index("deals_customer_idx").on(t.customerKey),
    index("deals_owner_idx").on(t.ownerId),
  ],
);

/** Cached AI profile summary + next-best-action (§22), regenerated on demand. */
export const customerAiSummary = pgTable("customer_ai_summary", {
  ...projectScope(),
  customerKey: text().primaryKey(),
  summary: text(),
  nextAction: text(),
  model: text(),
  createdBy: integer(),
  createdAt: ts().defaultNow(),
});

export type Note = typeof notes.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Complaint = typeof complaints.$inferSelect;
export type CustomerTag = typeof customerTags.$inferSelect;
export type CustomerAiSummary = typeof customerAiSummary.$inferSelect;
export type Deal = typeof deals.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;
export type CustomerSampleRow = typeof customerSamples.$inferSelect;
export type CustomerTrainingRow = typeof customerTraining.$inferSelect;
export type CustomerOwnership = typeof customerOwnership.$inferSelect;
export type CustomerContact = typeof customerContact.$inferSelect;
export type CustomerProfileRow = typeof customerProfile.$inferSelect;
export type CustomerAlias = typeof customerAliases.$inferSelect;
