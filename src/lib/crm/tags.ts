/** Manual customer tags (§13): list/add/remove + distinct tag list for the picker/filter. */
import { eq, sql, and, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { customerTags } from "@/db/schema";

export async function listTags(customerKey: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ tag: customerTags.tag })
    .from(customerTags)
    .where(eq(customerTags.customerKey, customerKey))
    .orderBy(customerTags.tag);
  return rows.map((r) => r.tag);
}

export async function addTag(customerKey: string, tag: string, userId: number): Promise<void> {
  const clean = tag.trim();
  if (!clean) return;
  const db = await getDb();
  await db
    .insert(customerTags)
    .values({ customerKey, tag: clean, createdBy: userId })
    .onConflictDoNothing();
}

/** Add a tag with no human author (createdBy = null) — for system-driven changes
 * such as an inbound STOP/opt-out translating into "Do not contact". */
export async function addSystemTag(customerKey: string, tag: string): Promise<void> {
  const clean = tag.trim();
  if (!clean) return;
  const db = await getDb();
  await db
    .insert(customerTags)
    .values({ customerKey, tag: clean, createdBy: null })
    .onConflictDoNothing();
}

export async function removeTag(customerKey: string, tag: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(customerTags)
    .where(and(eq(customerTags.customerKey, customerKey), eq(customerTags.tag, tag)));
}

/** Remove a tag only if it was system-set (createdBy IS NULL). Used by inbound
 * START/opt-in so a customer's text can lift an auto-applied "Do not contact"
 * but NOT one a human set deliberately (e.g. after a complaint) — that requires
 * human review to reverse. */
export async function removeSystemTag(customerKey: string, tag: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(customerTags)
    .where(
      and(
        eq(customerTags.customerKey, customerKey),
        eq(customerTags.tag, tag),
        isNull(customerTags.createdBy),
      ),
    );
}

/** Distinct tags in use, with how many customers carry each — for the filter + picker.
 *
 * Merged-away keys are excluded. A merge keeps the loser's opt-out tags on the
 * dead key on purpose (see mergeContacts — it is what makes an unmerge restore
 * the opt-out), and those rows are invisible everywhere else because every read
 * path resolves through customer_aliases. Counted here they would inflate
 * "Unsubscribed: email" by one per merged unsubscriber, so the filter would
 * promise more contacts than it can show. */
export async function allTags(): Promise<{ tag: string; count: number }[]> {
  const db = await getDb();
  const rows = await db
    .select({ tag: customerTags.tag, count: sql<number>`count(*)::int` })
    .from(customerTags)
    .where(sql`not exists (select 1 from customer_aliases a where a.old_key = ${customerTags.customerKey})`)
    .groupBy(customerTags.tag)
    .orderBy(customerTags.tag);
  return rows;
}
