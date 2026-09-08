/** Per-user settings (stored on users.preferences). Each user has their own.
 *
 * The values and types live in ./preferences-constants (no imports at all) and
 * are re-exported here so server callers are unaffected. CLIENT components must
 * import from that module directly — importing them through this one drags the
 * database layer into the browser bundle. */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
export * from "./preferences-constants";
import { DEFAULT_PREFERENCES, type UserPreferences } from "./preferences-constants";

export async function getUserPreferences(userId: number): Promise<UserPreferences> {
  const db = await getDb();
  const [u] = await db.select({ p: users.preferences }).from(users).where(eq(users.id, userId)).limit(1);
  return { ...DEFAULT_PREFERENCES, ...((u?.p as UserPreferences) ?? {}) };
}

export async function saveUserPreferences(userId: number, prefs: UserPreferences): Promise<void> {
  const db = await getDb();
  await db.update(users).set({ preferences: prefs, updatedAt: new Date() }).where(eq(users.id, userId));
}
