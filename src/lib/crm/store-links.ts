/** Store URL builders (§10). PURE — no DB. The base store URL comes from
 * getCredentials().wooStoreUrl (already trailing-slash-stripped); we still
 * tolerate a trailing slash here for safety. WooCommerce permalinks:
 *   product page : {base}/product/{slug}  (or fallback {base}/?p={id})
 *   add to cart  : {base}/?add-to-cart={id} */

function normBase(baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  const b = baseUrl.trim().replace(/\/+$/, "");
  return b.length ? b : null;
}

export function productUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null {
  const base = normBase(baseUrl);
  if (!base) return null;
  if (p.slug) return `${base}/product/${encodeURIComponent(p.slug)}`;
  if (p.id != null) return `${base}/?p=${p.id}`;
  return null;
}

export function reorderUrl(baseUrl: string | null, p: { slug?: string | null; id?: number | null }): string | null {
  const base = normBase(baseUrl);
  if (!base) return null;
  if (p.id != null) return `${base}/?add-to-cart=${p.id}`;
  if (p.slug) return `${base}/product/${encodeURIComponent(p.slug)}`; // can't add-to-cart without id → product page
  return null;
}
