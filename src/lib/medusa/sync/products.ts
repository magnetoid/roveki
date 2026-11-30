/**
 * Products and their categories, into the same mirror WooCommerce writes.
 *
 * Medusa keeps price on the variant, not the product, and a product can have
 * many variants in many currencies. The mirror holds one price per product, so
 * this takes the lowest price in the store's own currency — the "from" price a
 * catalogue would show — and keeps every variant in `raw` so nothing is lost.
 */
import { getDb } from "@/db";
import { wooCategories, wooProductCategories, wooProducts } from "@/db/schema";
import { setAllExcept } from "@/lib/woo/sync";
import { type MedusaGetBudget, type MedusaProductRaw } from "../client";
import { localIdsFor } from "./ids";
import { amount, at, bumpState, getCheckpoint, maxDate, paginate, type EntityStat } from "./shared";
import type { Deadline } from "@/lib/runtime/deadline";

/** Lowest variant price in `currency`, or the lowest in any currency when the
 * store quotes none in it. Null when the product has no priced variant at all —
 * which is a real state (an unpublished draft), not a zero. */
function fromPrice(p: MedusaProductRaw, currency: string | null): number | null {
  const prices = (p.variants ?? []).flatMap((v) => v.prices ?? []);
  const amounts = prices
    .filter((x) => x.amount != null && Number.isFinite(x.amount))
    .map((x) => ({ amount: x.amount as number, currency: x.currency_code?.toLowerCase() ?? null }));
  if (amounts.length === 0) return null;
  const inCurrency = currency ? amounts.filter((x) => x.currency === currency.toLowerCase()) : [];
  const pool = inCurrency.length ? inCurrency : amounts;
  return Math.min(...pool.map((x) => x.amount));
}

async function upsertCategories(rows: MedusaProductRaw[]): Promise<void> {
  const cats = new Map<string, { id: string; name?: string | null; handle?: string | null }>();
  for (const p of rows) for (const c of p.categories ?? []) cats.set(c.id, c);
  if (cats.size === 0) return;

  const db = await getDb();
  const ids = await localIdsFor("category", [...cats.keys()], db);
  const values = [...cats.values()]
    .map((c) => {
      const id = ids.get(c.id);
      return id == null ? null : { id, name: c.name ?? null, slug: c.handle ?? null, parent: null, count: null, raw: c as unknown };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);
  if (values.length === 0) return;

  await db
    .insert(wooCategories)
    .values(values)
    .onConflictDoUpdate({ target: wooCategories.id, set: setAllExcept(wooCategories, ["id"]) });
}

export async function upsertProducts(rows: MedusaProductRaw[], currency: string | null): Promise<number> {
  if (rows.length === 0) return 0;
  const db = await getDb();
  await upsertCategories(rows);

  const productIds = await localIdsFor(
    "product",
    rows.map((p) => p.id),
    db,
  );
  const categoryIds = await localIdsFor(
    "category",
    rows.flatMap((p) => (p.categories ?? []).map((c) => c.id)),
    db,
  );

  const values = rows
    .map((p) => {
      const id = productIds.get(p.id);
      if (id == null) return null;
      const price = fromPrice(p, currency);
      return {
        id,
        name: p.title ?? null,
        slug: p.handle ?? null,
        // Medusa's SKU lives on the variant; a single-variant product has one
        // meaningful SKU, and a multi-variant product has none at this level.
        sku: p.variants?.length === 1 ? (p.variants[0].sku ?? null) : null,
        brand: null,
        type: p.variants && p.variants.length > 1 ? "variable" : "simple",
        status: p.status ?? null,
        price: amount(price),
        regularPrice: amount(price),
        totalSales: null,
        dateCreated: at(p.created_at),
        dateModified: at(p.updated_at),
        raw: p as unknown,
        syncedAt: new Date(),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);
  if (values.length === 0) return 0;

  await db
    .insert(wooProducts)
    .values(values)
    .onConflictDoUpdate({ target: wooProducts.id, set: setAllExcept(wooProducts, ["id"]) });

  const links = rows.flatMap((p) => {
    const productId = productIds.get(p.id);
    if (productId == null) return [];
    return (p.categories ?? []).flatMap((c) => {
      const categoryId = categoryIds.get(c.id);
      return categoryId == null ? [] : [{ productId, categoryId }];
    });
  });
  if (links.length) await db.insert(wooProductCategories).values(links).onConflictDoNothing();

  return values.length;
}

export async function syncProducts(
  incremental: boolean,
  currency: string | null,
  clock: Deadline,
  budget: MedusaGetBudget = {},
): Promise<EntityStat> {
  const db = await getDb();
  const stat: EntityStat = { fetched: 0, upserted: 0, pages: 0 };
  const since = incremental ? await getCheckpoint(db, "products") : undefined;
  let high: Date | null = null;

  const params: Record<string, string | number | undefined> = {
    // thumbnail + images: the email designer shows a book cover (dynamic newsletters).
    fields: "*variants,*variants.prices,*categories,+thumbnail,*images",
    ...(since ? { order: "updated_at", updated_at: JSON.stringify({ $gte: since.toISOString() }) } : {}),
  };

  for await (const page of paginate<MedusaProductRaw>("products", "products", params, budget)) {
    stat.pages += 1;
    stat.fetched += page.length;
    stat.upserted += await upsertProducts(page, currency);
    for (const p of page) high = maxDate(high, at(p.updated_at));
    // Out of clock: stop on a page boundary with the checkpoint stamped below.
    if (clock.expired()) break;
  }

  await bumpState(db, "products", high, stat.upserted);
  return stat;
}
