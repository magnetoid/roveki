import { getClient } from "@/db";
import { escapeLike } from "@/lib/crm/contact-search";
import type { CampaignProduct } from "./commerce-mjml";

export type { CampaignProduct } from "./commerce-mjml";

/**
 * Product search for the email designer's commerce blocks. Reads ONLY the
 * local woo_products mirror (WooCommerce itself is never called — read-only
 * charter). Image/permalink live inside the raw Woo JSON, not columns
 * (extraction precedent: analytics/product-profile).
 */
export async function searchCampaignProducts(q: string, limit = 20): Promise<CampaignProduct[]> {
  const capped = Math.min(50, Math.max(1, limit));
  // Escaped: the pattern is assembled in SQL (`ilike '%' || $1 || '%'`), so a
  // raw `%` here is a wildcard and the "search" returns the whole catalogue
  // ordered by sales — which looks like a working search, which is why nobody
  // noticed. The `$1 = ''` guard above only covers the empty term.
  const needle = escapeLike(q.trim());
  const { rows } = await getClient().query<CampaignProduct>(
    `select id,
            coalesce(name, '(unnamed)') as name,
            price::text as price,
            regular_price::text as "regularPrice",
            sku,
            raw->'images'->0->>'src' as "imageUrl",
            raw->>'permalink' as "permalink"
       from woo_products
      where status = 'publish'
        and ($1 = '' or name ilike '%' || $1 || '%' or sku ilike '%' || $1 || '%')
      order by total_sales desc nulls last, name asc
      limit $2`,
    [needle, capped],
  );
  return rows;
}
