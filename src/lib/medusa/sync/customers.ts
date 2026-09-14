/**
 * Customers, into the same `woo_customers` mirror WooCommerce writes, so the
 * contacts list, segments and every customer metric work on a Medusa store
 * without knowing which store it is.
 *
 * Medusa does not carry lifetime order counts or spend on the customer record
 * the way WooCommerce does, so those columns are left null here rather than
 * guessed — the recompute derives both from the orders it just imported, which
 * is the authoritative source either way.
 */
import { getDb } from "@/db";
import { wooCustomers } from "@/db/schema";
import { setAllExcept } from "@/lib/woo/sync";
import { medusaGet, type MedusaCustomerRaw, type MedusaGetBudget } from "../client";
import { localIdsFor } from "./ids";
import { at, bumpState, getCheckpoint, maxDate, norm, paginate, type EntityStat } from "./shared";
import type { Deadline } from "@/lib/runtime/deadline";

export async function upsertCustomers(rows: MedusaCustomerRaw[]): Promise<number> {
  if (rows.length === 0) return 0;
  const db = await getDb();
  const ids = await localIdsFor(
    "customer",
    rows.map((c) => c.id),
    db,
  );

  const values = rows
    .map((c) => {
      const id = ids.get(c.id);
      if (id == null) return null;
      return {
        id,
        email: c.email ?? null,
        emailNormalized: norm(c.email),
        firstName: c.first_name ?? null,
        lastName: c.last_name ?? null,
        username: c.has_account ? (c.email ?? null) : null,
        isPayingCustomer: null,
        ordersCount: null,
        totalSpent: null,
        dateCreated: at(c.created_at),
        dateModified: at(c.updated_at),
        raw: c as unknown,
        syncedAt: new Date(),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);
  if (values.length === 0) return 0;

  await db
    .insert(wooCustomers)
    .values(values)
    .onConflictDoUpdate({ target: wooCustomers.id, set: setAllExcept(wooCustomers, ["id"]) });
  return values.length;
}

/** One customer by Medusa id — the single-record path the ingest webhook uses. */
export async function upsertCustomerById(externalId: string): Promise<boolean> {
  const res = await medusaGet<MedusaCustomerRaw>("customers", "customers", { id: externalId, limit: 1 });
  const row = res.data.find((c) => c.id === externalId);
  if (!row) return false;
  await upsertCustomers([row]);
  return true;
}

export async function syncCustomers(
  incremental: boolean,
  clock: Deadline,
  budget: MedusaGetBudget = {},
): Promise<EntityStat> {
  const db = await getDb();
  const stat: EntityStat = { fetched: 0, upserted: 0, pages: 0 };
  const since = incremental ? await getCheckpoint(db, "customers") : undefined;
  let high: Date | null = null;

  const params: Record<string, string | number | undefined> = since
    ? { order: "updated_at", updated_at: JSON.stringify({ $gte: since.toISOString() }) }
    : {};

  for await (const page of paginate<MedusaCustomerRaw>("customers", "customers", params, budget)) {
    stat.pages += 1;
    stat.fetched += page.length;
    stat.upserted += await upsertCustomers(page);
    for (const c of page) high = maxDate(high, at(c.updated_at));
    // Out of clock: stop on a page boundary with the checkpoint stamped below,
    // so the next run resumes here instead of restarting the window.
    if (clock.expired()) break;
  }

  await bumpState(db, "customers", high, stat.upserted);
  return stat;
}
