/**
 * The Medusa → mirror identity map.
 *
 * Medusa names everything with a ULID string; the store mirror the whole CRM
 * reads is keyed by integer. Every Medusa id therefore gets one stable integer,
 * allocated on first sight and never reused.
 *
 * A table rather than a hash: a 32-bit hash over a hundred thousand orders
 * collides with near-certainty, and a collision here merges two customers'
 * orders into one with no error anywhere. A row per id costs a lookup and
 * cannot collide.
 */
import { and, eq, inArray } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { medusaIdMap } from "@/db/schema";

export type IdKind = "order" | "customer" | "product" | "order_item" | "category";

/**
 * Integers for a batch of Medusa ids of one kind, allocating any not seen
 * before. Batched deliberately: the orders pass resolves a page of ids at once,
 * so a hundred orders cost two queries rather than two hundred.
 *
 * Concurrent allocation is safe — the insert is ON CONFLICT DO NOTHING against
 * the (kind, external_id) unique index, and the follow-up SELECT reads whatever
 * won. Two syncs cannot mint two integers for the same Medusa id.
 */
export async function localIdsFor(
  kind: IdKind,
  externalIds: readonly string[],
  db?: DB,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(externalIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const d = db ?? (await getDb());

  const existing = await d
    .select({ externalId: medusaIdMap.externalId, localId: medusaIdMap.localId })
    .from(medusaIdMap)
    .where(and(eq(medusaIdMap.kind, kind), inArray(medusaIdMap.externalId, ids)));
  for (const row of existing) out.set(row.externalId, row.localId);

  const missing = ids.filter((id) => !out.has(id));
  if (missing.length === 0) return out;

  await d
    .insert(medusaIdMap)
    .values(missing.map((externalId) => ({ kind, externalId })))
    .onConflictDoNothing();

  const minted = await d
    .select({ externalId: medusaIdMap.externalId, localId: medusaIdMap.localId })
    .from(medusaIdMap)
    .where(and(eq(medusaIdMap.kind, kind), inArray(medusaIdMap.externalId, missing)));
  for (const row of minted) out.set(row.externalId, row.localId);

  return out;
}

/** One id. Prefer `localIdsFor` inside a loop — this is for single-record paths. */
export async function localIdFor(kind: IdKind, externalId: string, db?: DB): Promise<number> {
  const map = await localIdsFor(kind, [externalId], db);
  const id = map.get(externalId);
  if (id == null) throw new Error(`Could not allocate a local id for ${kind} ${externalId}`);
  return id;
}

/** The Medusa id behind a mirror integer — for links back to the Medusa admin. */
export async function externalIdFor(kind: IdKind, localId: number, db?: DB): Promise<string | null> {
  const d = db ?? (await getDb());
  const [row] = await d
    .select({ externalId: medusaIdMap.externalId })
    .from(medusaIdMap)
    .where(and(eq(medusaIdMap.kind, kind), eq(medusaIdMap.localId, localId)));
  return row?.externalId ?? null;
}
