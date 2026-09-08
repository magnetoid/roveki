import {
  pgTable,
  integer,
  text,
  numeric,
  jsonb,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { PlaceResult, ProspectEmail, ProspectEnrichment, ProspectStatus } from "@/lib/leadfinder/types";
import { ts, projectScope } from "./_core";

/** Lead prospects (Lead Finder plugin). Businesses found via Google Places
 * Text Search, saved for enrichment (emails from the website / Hunter.io /
 * Companies House) and import into customer_metrics as manual contacts. */
export const leadProspects = pgTable(
  "lead_prospects",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    placeId: text().notNull(), // Google Place id — dedup key across searches
    name: text().notNull(),
    address: text(),
    phone: text(),
    website: text(),
    domain: text(), // hostname derived from website (drives Hunter / scrape)
    category: text(), // primary Google place type, humanized
    rating: numeric({ precision: 2, scale: 1 }),
    ratingCount: integer(),
    mapsUrl: text(), // google maps link for the place
    businessStatus: text(), // OPERATIONAL | CLOSED_TEMPORARILY | CLOSED_PERMANENTLY
    searchQuery: text(), // the query that surfaced this prospect
    status: text().$type<ProspectStatus>().notNull().default("new"),
    emails: jsonb().$type<ProspectEmail[]>().notNull().default([]),
    enrichment: jsonb().$type<ProspectEnrichment | null>(),
    enrichedAt: ts(),
    customerKey: text(), // set when imported as a CRM contact
    createdBy: integer(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    // Place id is unique per project, not global, so two tenants can independently
    // prospect the same Google Place (projectId is NOT NULL with a default).
    uniqueIndex("lead_prospects_place_uq").on(t.projectId, t.placeId),
    index("lead_prospects_status_idx").on(t.status),
    index("lead_prospects_customer_idx").on(t.customerKey),
  ],
);

/** Saved Lead Finder searches (Lead Finder plugin) — SHARED across every user in
 * the project. Each search caches its Google Places hits as jsonb so re-opening
 * it never re-scrapes; a manual Refresh re-runs it. Deduped per project by a
 * normalized query key, so running the same search updates its existing thread. */
export const leadSearches = pgTable(
  "lead_searches",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    query: text().notNull(), // as typed (trimmed) — for display
    queryKey: text().notNull(), // normalized (lower + collapsed whitespace) — dedup key
    minRating: numeric({ precision: 2, scale: 1 }),
    results: jsonb().$type<PlaceResult[]>().notNull().default([]), // cached Places hits
    resultCount: integer().notNull().default(0),
    nextPageToken: text(), // Google Places pagination token for "Load more"
    lastRunAt: ts().defaultNow(),
    createdBy: integer(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("lead_searches_query_uq").on(t.projectId, t.queryKey),
    index("lead_searches_last_run_idx").on(t.lastRunAt),
  ],
);

export type LeadProspect = typeof leadProspects.$inferSelect;
export type LeadSearch = typeof leadSearches.$inferSelect;
