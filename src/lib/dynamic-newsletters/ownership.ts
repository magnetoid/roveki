import { getClient } from "@/db";
import { normalizeEmail } from "@/lib/auth/users";
import { normaliseTitle } from "./titles";
import type { OwnedBooks } from "./slots";

/**
 * What a reader already owns, from every order Roveki has for them.
 *
 * Deliberately NOT the analytics paid list: the Medusa sync maps imported
 * orders with no captured payment to `pending`, authorised-only ones to
 * `on-hold` and part-refunds to `partially-refunded`, none of which are
 * "paid" — but each is still a book the reader bought. Owning is not revenue.
 * WooCommerce's own `checkout-draft` (an abandoned checkout) and `trash` sit
 * with the design's draft/cancelled/failed/refunded as not owned.
 */
export const NOT_OWNED_STATUSES = ["cancelled", "failed", "refunded", "draft", "checkout-draft", "trash"] as const;

/**
 * One query per reader, keyed on the indexed `email_normalized`: the reader's
 * own key plus every email merged into it (customer_aliases), so a merge keeps
 * counting the duplicate's orders. Returns each line's product, SKU and titles
 * — the line name, the linked product's name, and Medusa's `product_title`
 * from the order's raw items — so lines imported without a product link still
 * match by SKU or title.
 */
export async function loadOwnedBooks(customerKey: string): Promise<OwnedBooks> {
  const { rows } = await getClient().query<{ product_id: number | null; sku: string | null; title: string | null }>(
    `WITH mine AS (
       SELECT o.id, o.raw
         FROM woo_orders o
        WHERE o.email_normalized IN (SELECT $1::text UNION SELECT old_key FROM customer_aliases WHERE new_key = $1)
          AND coalesce(o.status, '') <> ALL($2)
     )
     SELECT i.product_id, i.sku, i.name AS title
       FROM mine JOIN woo_order_items i ON i.order_id = mine.id
     UNION ALL
     SELECT NULL, NULL, p.name
       FROM mine JOIN woo_order_items i ON i.order_id = mine.id JOIN woo_products p ON p.id = i.product_id
     UNION ALL
     SELECT NULL, NULL, it->>'product_title'
       FROM mine, jsonb_array_elements(CASE WHEN jsonb_typeof(mine.raw->'items') = 'array' THEN mine.raw->'items' ELSE '[]'::jsonb END) it`,
    [customerKey, [...NOT_OWNED_STATUSES]],
  );
  const owned: OwnedBooks = { productIds: new Set(), skus: new Set(), titles: new Set() };
  for (const r of rows) {
    if (r.product_id != null && r.product_id > 0) owned.productIds.add(r.product_id);
    const sku = r.sku?.trim().toLowerCase();
    if (sku) owned.skus.add(sku);
    const title = r.title ? normaliseTitle(r.title) : "";
    if (title) owned.titles.add(title);
  }
  return owned;
}

/** The customer key a typed email belongs to: normalised, then followed
 * through a merge when that email was merged into another customer. */
export async function resolveCustomerKey(email: string): Promise<string> {
  const key = normalizeEmail(email);
  const { rows } = await getClient().query<{ new_key: string }>(
    `SELECT new_key FROM customer_aliases WHERE old_key = $1`,
    [key],
  );
  return rows[0]?.new_key ?? key;
}
