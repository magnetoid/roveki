/**
 * White-label asset paths for landing-page images (#19 follow-up — the last gap
 * in the white-label coverage map). An upload returns a RELATIVE path
 * (`/api/public/asset/landing/…`), served from whatever domain hosts the page,
 * so the brand domain — and any future domain change — is automatic.
 *
 * Only the `landing/` prefix is ever served. Customer documents and backup
 * archives live in the same store and must never become publicly reachable,
 * which is what `isProxyableAssetPath` is for.
 *
 * There used to be a `rewriteBlobAssetUrls` here that swapped absolute Vercel
 * Blob CDN URLs out of already-published HTML at serve time. It is gone with the
 * rest of the Vercel coupling: no page can contain such a URL, because the Blob
 * token was never set on this host, so nothing was ever uploaded to that store.
 */

export const ASSET_PROXY_BASE = "/api/public/asset/";

/** Pathnames the public proxy will serve: landing/<safe-filename> only. */
export function isProxyableAssetPath(path: string): boolean {
  return /^landing\/[A-Za-z0-9._-]+$/.test(path);
}

/** The relative proxied URL for a blob pathname (caller ensures proxyable). */
export function proxiedAssetUrl(pathname: string): string {
  return ASSET_PROXY_BASE + pathname;
}

