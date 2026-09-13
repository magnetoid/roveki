/**
 * Categories and products.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { inArray } from "drizzle-orm";
import { type DB } from "@/db";
import { wooProducts, wooCategories, wooProductCategories } from "@/db/schema";
import { type WooProductRaw, type WooCategoryRaw } from "../client";
import { deadline } from "@/lib/runtime/deadline";

import { type EntityStat, cleanRaw, gmt, maxDate, numStr, setAllExcept, paginate } from "./shared";

export async function syncCategories(db: DB): Promise<EntityStat> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  for await (const batch of paginate<WooCategoryRaw>("products/categories", {})) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;
    await db
      .insert(wooCategories)
      .values(
        batch.map((c) => ({
          id: c.id,
          name: c.name ?? null,
          slug: c.slug ?? null,
          parent: c.parent ?? null,
          count: c.count ?? null,
          raw: cleanRaw(c),
        })),
      )
      .onConflictDoUpdate({ target: wooCategories.id, set: setAllExcept(wooCategories, ["id"]) });
    upserted += batch.length;
  }
  return { fetched, upserted, pages };
}

export async function syncProducts(
  db: DB,
  modifiedAfter?: Date,
  /**
   * Wall clock for this step. Products are pulled by `modified_after` and
   * checkpointed by the caller, so stopping between pages costs latency, never
   * correctness — the next run resumes from the watermark. Unbudgeted, a first
   * run or a bulk catalogue edit can eat the whole function AHEAD of the order
   * sync and the recompute behind it, which is the outage in a different step.
   */
  budgetMs?: number,
): Promise<EntityStat & { maxMod: Date | null; truncated?: boolean }> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  let truncated = false;
  let maxMod: Date | null = null;
  const budget = deadline(budgetMs);
  const params: Record<string, string | boolean> = { dates_are_gmt: true, status: "any" };
  if (modifiedAfter) params.modified_after = modifiedAfter.toISOString();

  for await (const batch of paginate<WooProductRaw>("products", params)) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;

    const rows = batch.map((p) => {
      const dateModified = gmt(p.date_modified_gmt);
      maxMod = maxDate(maxMod, dateModified);
      return {
        id: p.id,
        name: p.name ?? null,
        slug: p.slug ?? null,
        sku: p.sku ?? null,
        brand: p.brands?.[0]?.name ?? null,
        type: p.type ?? null,
        status: p.status ?? null,
        price: numStr(p.price),
        regularPrice: numStr(p.regular_price),
        totalSales: p.total_sales ?? null,
        dateCreated: gmt(p.date_created_gmt),
        dateModified,
        raw: cleanRaw(p),
        syncedAt: new Date(),
      };
    });
    await db
      .insert(wooProducts)
      .values(rows)
      .onConflictDoUpdate({ target: wooProducts.id, set: setAllExcept(wooProducts, ["id"]) });

    const ids = batch.map((p) => p.id);
    await db.delete(wooProductCategories).where(inArray(wooProductCategories.productId, ids));
    const pcRows = batch.flatMap((p) =>
      (p.categories ?? []).map((c) => ({ productId: p.id, categoryId: c.id })),
    );
    if (pcRows.length) {
      await db.insert(wooProductCategories).values(pcRows).onConflictDoNothing();
    }
    upserted += rows.length;
    // Checked AFTER a page, so a zero budget still makes progress rather than
    // none. `maxMod` is returned as normal, so the caller's checkpoint advances
    // to exactly what was pulled and the next run picks up from there.
    if (budget.expired()) {
      truncated = true;
      console.warn(`[woo] product sync hit its budget after ${fetched} products — resuming from the checkpoint next run`);
      break;
    }
  }
  return { fetched, upserted, pages, maxMod, truncated };
}

