/**
 * Customers — the paged sync and the single-customer upsert the ingest
 * webhook uses.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { getDb, type DB } from "@/db";
import { wooCustomers } from "@/db/schema";
import { wooGet, type WooCustomerRaw } from "../client";

import { type EntityStat, cleanRaw, gmt, maxDate, norm, numStr, setAllExcept, paginate } from "./shared";
export async function syncCustomers(
  db: DB,
): Promise<EntityStat & { maxMod: Date | null }> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  let maxMod: Date | null = null;
  // NOTE: the WooCommerce customers collection endpoint has no server-side date
  // filter — `modified_after` is silently ignored by core WC (unlike products and
  // orders). So this always full-scans; callers must gate how often it runs rather
  // than rely on an incremental delta here.
  const params: Record<string, string | boolean> = {
    role: "all",
    _fields:
      "id,email,first_name,last_name,username,is_paying_customer,orders_count,total_spent,date_created_gmt,date_modified_gmt",
  };

  for await (const batch of paginate<WooCustomerRaw>("customers", params)) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;
    const r = await upsertCustomers(db, batch);
    upserted += r.upserted;
    maxMod = maxDate(maxMod, r.maxMod);
  }
  return { fetched, upserted, pages, maxMod };
}

/**
 * Map + upsert a batch of Woo customers by Woo id (idempotent). Shared by the full
 * customer sync and the registration-push path so both write identical rows.
 */
export async function upsertCustomers(
  db: DB,
  batch: WooCustomerRaw[],
): Promise<{ upserted: number; maxMod: Date | null }> {
  if (!batch.length) return { upserted: 0, maxMod: null };
  let maxMod: Date | null = null;
  const rows = batch.map((c) => {
    const dateModified = gmt(c.date_modified_gmt);
    maxMod = maxDate(maxMod, dateModified);
    return {
      id: c.id,
      email: c.email ?? null,
      emailNormalized: norm(c.email),
      firstName: c.first_name ?? null,
      lastName: c.last_name ?? null,
      username: c.username ?? null,
      isPayingCustomer: c.is_paying_customer ?? null,
      ordersCount: c.orders_count ?? null,
      totalSpent: numStr(c.total_spent),
      dateCreated: gmt(c.date_created_gmt),
      dateModified,
      raw: cleanRaw(c),
      syncedAt: new Date(),
    };
  });
  await db
    .insert(wooCustomers)
    .values(rows)
    .onConflictDoUpdate({ target: wooCustomers.id, set: setAllExcept(wooCustomers, ["id"]) });
  return { upserted: rows.length, maxMod };
}

/**
 * Fetch ONE customer from Woo REST by id and upsert it — the registration-push
 * path (the plugin signals `customer.created`; we pull the authoritative record
 * rather than trust a pushed payload). Idempotent by Woo customer id. Returns the
 * raw customer so the caller can also seed a CRM contact, or null if the id
 * doesn't resolve (forged/deleted).
 */
export async function upsertCustomerById(id: number): Promise<WooCustomerRaw | null> {
  const db = await getDb();
  // role=customer so a WP-core user_register for a non-shopper (staff/admin)
  // resolves to nothing here — only genuine customers become CRM contacts.
  const page = await wooGet<WooCustomerRaw>("customers", { include: id, per_page: 1, role: "customer" });
  const c = page.data.find((x) => x.id === id) ?? page.data[0];
  if (!c) return null;
  await upsertCustomers(db, [c]);
  return c;
}

