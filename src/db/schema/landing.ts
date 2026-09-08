import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { LandingStatus, LandingSeo, LandingFormConfig } from "@/lib/landing/types";
import { ts, projectScope } from "./_core";

/** Landing pages (landing-pages plugin) — visually-built pages published at a
 * public /p/{slug}. `doc` is the GrapesJS project JSON (re-edit source); `html`
 * + `css` are the rendered export actually served. */
export const landingPages = pgTable(
  "landing_pages",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    name: text().notNull(),
    slug: text().notNull(),
    status: text().$type<LandingStatus>().notNull().default("draft"),
    html: text().notNull().default(""),
    css: text().notNull().default(""),
    doc: jsonb().$type<unknown | null>(), // GrapesJS getProjectData() snapshot
    seo: jsonb().$type<LandingSeo | null>(),
    form: jsonb().$type<LandingFormConfig | null>(),
    viewCount: integer().notNull().default(0),
    submissionCount: integer().notNull().default(0),
    publishedAt: ts(),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("landing_pages_slug_uq").on(t.projectId, t.slug),
    index("landing_pages_status_idx").on(t.status),
  ],
);

/** One row per lead-form submission — this IS the opt-in consent record
 * (consentGiven + consentText + createdAt + ip + sourceUrl). Kept even if the
 * page is deleted, so consent provenance outlives the page. */
export const landingSubmissions = pgTable(
  "landing_submissions",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    pageId: integer().notNull(),
    customerKey: text(), // set once the contact is upserted
    email: text().notNull(),
    name: text(),
    phone: text(),
    company: text(),
    message: text(),
    extras: jsonb().$type<Record<string, string> | null>(),
    consentGiven: boolean().notNull().default(false),
    consentText: text(),
    sourceUrl: text(),
    utm: jsonb().$type<Record<string, string> | null>(),
    ip: text(),
    userAgent: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("landing_submissions_page_idx").on(t.pageId),
    index("landing_submissions_customer_idx").on(t.customerKey),
  ],
);

export type LandingPage = typeof landingPages.$inferSelect;
export type LandingSubmission = typeof landingSubmissions.$inferSelect;
