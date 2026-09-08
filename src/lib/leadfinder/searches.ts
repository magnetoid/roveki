/**
 * Saved Lead Finder searches (Lead Finder plugin) — SHARED across every user in
 * the project. Persistence only; the scrape (Google Places) is orchestrated by
 * the API route, which hands the merged result set here to cache. Deduped per
 * project by a normalized query key so re-running a query updates its thread.
 */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { leadSearches, type LeadSearch } from "@/db/schema";
import type { PlaceResult } from "@/lib/leadfinder/types";

/** Canonical dedup key: lower + collapse whitespace + trim. */
export function normalizeQueryKey(q: string): string {
  return q.toLowerCase().replace(/\s+/g, " ").trim();
}

export interface UpsertSearchInput {
  query: string;
  minRating: number | null;
  results: PlaceResult[];
  nextPageToken: string | null;
}

/** Insert or update the shared saved search for this (project, normalized query).
 * `results` is stored wholesale — the caller merges pages before calling. */
export async function upsertSearch(input: UpsertSearchInput, userId: number): Promise<LeadSearch> {
  const db = await getDb();
  const query = input.query.trim();
  const queryKey = normalizeQueryKey(query);
  const results = [...new Map(input.results.map((p) => [p.placeId, p])).values()];
  const minRating = input.minRating != null ? String(input.minRating) : null;
  const now = new Date();
  const [row] = await db
    .insert(leadSearches)
    .values({
      query,
      queryKey,
      minRating,
      results,
      resultCount: results.length,
      nextPageToken: input.nextPageToken,
      lastRunAt: now,
      createdBy: userId,
    })
    .onConflictDoUpdate({
      target: [leadSearches.projectId, leadSearches.queryKey],
      set: {
        query,
        minRating,
        results,
        resultCount: results.length,
        nextPageToken: input.nextPageToken,
        lastRunAt: now,
        updatedAt: now,
      },
    })
    .returning();
  return row;
}

/** All saved searches for the project, most-recently-run first. */
export async function listSearches(limit = 200): Promise<LeadSearch[]> {
  const db = await getDb();
  return db.select().from(leadSearches).orderBy(desc(leadSearches.lastRunAt)).limit(limit);
}

export async function getSearch(id: number): Promise<LeadSearch | null> {
  const db = await getDb();
  const [row] = await db.select().from(leadSearches).where(eq(leadSearches.id, id)).limit(1);
  return row ?? null;
}

/** Look up the existing saved search for a query (for load-more merges). */
export async function getSearchByKey(query: string): Promise<LeadSearch | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(leadSearches)
    .where(eq(leadSearches.queryKey, normalizeQueryKey(query)))
    .limit(1);
  return row ?? null;
}

export async function deleteSearch(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(leadSearches).where(eq(leadSearches.id, id));
}
