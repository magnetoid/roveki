/**
 * Book links for stores that don't give a product a page address.
 *
 * WooCommerce products carry their own `permalink`. Medusa products carry only
 * a `handle` (mirrored into `woo_products.slug`), because the storefront is a
 * separate app whose URL scheme Medusa doesn't know. The admin types that
 * scheme once, as a pattern such as `https://shop.example.com/products/{handle}`,
 * on the Dynamic newsletters config page. Pure and client-safe.
 */

export const HANDLE_TOKEN = "{handle}";

/** The product's shop page from the pattern, or null when either is missing. */
export function buildShopLink(pattern: string, handle: string | null | undefined): string | null {
  if (!pattern || !handle) return null;
  return pattern.split(HANDLE_TOKEN).join(encodeURIComponent(handle));
}

/** A user-facing error for a pattern that can't produce a link, else null.
 * An empty pattern is valid: it clears the setting. */
export function validateShopLinkPattern(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return null;
  let url: URL | null = null;
  try {
    url = new URL(p.split(HANDLE_TOKEN).join("x"));
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return "The link pattern must be a full address starting with http:// or https://";
  }
  if (!p.includes(HANDLE_TOKEN)) {
    return "The link pattern must contain {handle}, where each book's handle goes";
  }
  return null;
}
