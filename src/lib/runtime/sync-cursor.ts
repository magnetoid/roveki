import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { syncState } from "@/db/schema";

/**
 * Resume cursors for paginated pulls that are BUDGETED.
 *
 * A step with a time budget and no cursor is worse than an unbudgeted one on a
 * large list: it restarts from the first page every tick, so it re-reads the
 * same head forever and the tail is never read at all. The budget stops it
 * killing the function; the cursor is what makes the work actually finish.
 *
 * Deliberately tiny and generic — `sync_state` already exists per entity, this
 * just adds the opaque-token case alongside the timestamp high-water marks.
 */

/** Where a previous budget-limited pass stopped, or null to start fresh. */
export async function readSyncCursor(entity: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select({ cursor: syncState.cursor }).from(syncState).where(eq(syncState.entity, entity));
  return row?.cursor ?? null;
}

/**
 * Record where to resume. `cursor` null means the pass completed — the next one
 * starts from the beginning, which is what a refresh pass should do.
 */
export async function writeSyncCursor(entity: string, cursor: string | null, scanned = 0): Promise<void> {
  const db = await getDb();
  await db
    .insert(syncState)
    .values({ entity, cursor, lastSyncedAt: new Date(), totalSynced: scanned })
    .onConflictDoUpdate({
      target: syncState.entity,
      set: {
        cursor,
        lastSyncedAt: new Date(),
        // Cumulative across resumed slices, so the number means "contacts read"
        // rather than "contacts read in the final slice".
        totalSynced: sql`${syncState.totalSynced} + ${scanned}`,
      },
    });
}
