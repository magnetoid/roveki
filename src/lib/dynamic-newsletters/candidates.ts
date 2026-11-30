import { getClient } from "@/db";
import { productCardColumns, toCampaignProduct, PUBLISHED_STATUSES, type ProductCardRow } from "@/lib/campaigns/products";
import { NOT_OWNED_STATUSES } from "./ownership";
import type { BookCandidate } from "./slots";

/**
 * The books a send can choose from, loaded once per campaign batch from the
 * local mirror (the store is never called): the author's picks, and the
 * best-seller fallback that fills the slots picks leave.
 */

/** How many best-sellers to keep. A reader would have to own all of them,
 * and every pick, before a slot falls back to a book they own. */
export const BEST_SELLER_POOL = 50;

// Every SKU that identifies the product: its own, plus each Medusa variant's
// (a multi-variant Medusa product has no product-level SKU in the mirror).
const SKUS_SQL = `array_remove(array_prepend(p.sku, coalesce((
    SELECT array_agg(v->>'sku')
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.raw->'variants') = 'array' THEN p.raw->'variants' ELSE '[]'::jsonb END) v
  ), '{}')), NULL) AS skus`;

type Row = ProductCardRow & { skus: string[] | null };

function toCandidate(r: Row, shopLinkPattern: string): BookCandidate {
  const { skus, ...card } = r;
  return { ...toCampaignProduct(card, shopLinkPattern), skus: skus ?? [] };
}

/** The picks in the author's order. A pick that has since been unpublished or
 * deleted is skipped: its link would lead nowhere. */
export async function loadPickCandidates(ids: number[], shopLinkPattern: string): Promise<BookCandidate[]> {
  if (ids.length === 0) return [];
  const { rows } = await getClient().query<Row>(
    `SELECT ${productCardColumns("p")}, ${SKUS_SQL}
       FROM woo_products p
      WHERE p.id = ANY($1) AND p.status = ANY($2)`,
    [ids, [...PUBLISHED_STATUSES]],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [toCandidate(r, shopLinkPattern)] : [];
  });
}

/**
 * Published products ranked by distinct buyers in the last 90 days, then
 * all-time buyers, then newest. Products with no sales are included, so the
 * pool is never empty while anything is published (imported history can sit
 * outside the 90-day window). Only order lines linked to a product can count
 * towards a product's sales.
 */
export async function loadBestSellers(o: {
  fillCategoryIds: number[];
  shopLinkPattern: string;
  limit?: number;
}): Promise<BookCandidate[]> {
  const params: unknown[] = [[...PUBLISHED_STATUSES], [...NOT_OWNED_STATUSES], o.limit ?? BEST_SELLER_POOL];
  let categoryFilter = "";
  if (o.fillCategoryIds.length) {
    params.push(o.fillCategoryIds);
    categoryFilter = `AND EXISTS (SELECT 1 FROM woo_product_categories pc
                                   WHERE pc.product_id = p.id AND pc.category_id = ANY($4))`;
  }
  const { rows } = await getClient().query<Row>(
    `WITH sales AS (
       SELECT i.product_id,
              count(DISTINCT o.email_normalized) FILTER (WHERE o.date_created >= now() - interval '90 days') AS recent,
              count(DISTINCT o.email_normalized) AS alltime
         FROM woo_order_items i
         JOIN woo_orders o ON o.id = i.order_id
        WHERE i.product_id > 0 AND o.email_normalized IS NOT NULL
          AND coalesce(o.status, '') <> ALL($2)
        GROUP BY i.product_id
     )
     SELECT ${productCardColumns("p")}, ${SKUS_SQL}
       FROM woo_products p
       LEFT JOIN sales s ON s.product_id = p.id
      WHERE p.status = ANY($1) ${categoryFilter}
      ORDER BY coalesce(s.recent, 0) DESC, coalesce(s.alltime, 0) DESC, p.id DESC
      LIMIT $3`,
    params,
  );
  return rows.map((r) => toCandidate(r, o.shopLinkPattern));
}
