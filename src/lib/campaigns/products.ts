import { getClient } from "@/db";
import { escapeLike } from "@/lib/crm/contact-search";
import { getDynamicNewsletterSettings } from "@/lib/settings";
import { buildShopLink } from "@/lib/dynamic-newsletters/links";
import type { CampaignProduct } from "./commerce-mjml";

export type { CampaignProduct } from "./commerce-mjml";

/** Product statuses that mean "on sale in the shop": WooCommerce says
 * `publish`, Medusa says `published`. Both stores write the same mirror. */
export const PUBLISHED_STATUSES = ["publish", "published"] as const;

/** A product card row as the SQL below returns it, before the link fallback. */
export interface ProductCardRow extends CampaignProduct {
  slug: string | null;
}

/**
 * The select list for a product card from `woo_products <alias>`.
 *
 * Image and link live in the raw store JSON, not in columns (extraction
 * precedent: analytics/product-profile). WooCommerce gives `images[].src` and
 * a `permalink`; Medusa gives a `thumbnail`, `images[].url` and only a handle
 * (mirrored to `slug`), so its link is built from the shop link pattern by
 * toCampaignProduct.
 */
export function productCardColumns(alias: string): string {
  const a = alias;
  return `${a}.id,
            coalesce(${a}.name, '(unnamed)') as name,
            ${a}.price::text as price,
            ${a}.regular_price::text as "regularPrice",
            ${a}.sku,
            coalesce(${a}.raw->'images'->0->>'src', nullif(${a}.raw->>'thumbnail', ''), ${a}.raw->'images'->0->>'url') as "imageUrl",
            ${a}.raw->>'permalink' as "permalink",
            ${a}.slug`;
}

/** The card a designer block or a book slot uses: the store's own permalink,
 * else a link built from the shop link pattern and the product's handle. */
export function toCampaignProduct(row: ProductCardRow, shopLinkPattern: string): CampaignProduct {
  const { slug, ...card } = row;
  return { ...card, permalink: card.permalink || buildShopLink(shopLinkPattern, slug) };
}

/**
 * Product search for the email designer's commerce blocks. Reads ONLY the
 * local product mirror (the store itself is never called — read-only charter).
 */
export async function searchCampaignProducts(q: string, limit = 20): Promise<CampaignProduct[]> {
  const capped = Math.min(50, Math.max(1, limit));
  // Escaped: the pattern is assembled in SQL (`ilike '%' || $1 || '%'`), so a
  // raw `%` here is a wildcard and the "search" returns the whole catalogue
  // ordered by sales — which looks like a working search, which is why nobody
  // noticed. The `$1 = ''` guard above only covers the empty term.
  const needle = escapeLike(q.trim());
  const [{ shopLinkPattern }, { rows }] = await Promise.all([
    getDynamicNewsletterSettings(),
    getClient().query<ProductCardRow>(
      `select ${productCardColumns("p")}
         from woo_products p
        where p.status = ANY($3)
          and ($1 = '' or p.name ilike '%' || $1 || '%' or p.sku ilike '%' || $1 || '%')
        order by p.total_sales desc nulls last, p.name asc
        limit $2`,
      [needle, capped, [...PUBLISHED_STATUSES]],
    ),
  ]);
  return rows.map((r) => toCampaignProduct(r, shopLinkPattern));
}
