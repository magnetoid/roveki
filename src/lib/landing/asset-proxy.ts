/**
 * White-label asset proxy for landing-page images (#19 follow-up — the last
 * gap in the white-label coverage map). Uploaded images used to embed raw
 * Vercel Blob CDN URLs (`https://<store>.public.blob.vercel-storage.com/…`)
 * into published page HTML, leaking the vendor domain on brand pages.
 *
 * Fix, in two halves:
 *  - new uploads return a RELATIVE proxied path (`/api/public/asset/landing/…`)
 *    — served from whatever domain hosts the page, so the brand domain (and any
 *    future domain change) is automatic;
 *  - already-published pages are rewritten at serve time with
 *    `rewriteBlobAssetUrls`, so existing content heals with zero migration.
 *
 * Only the `landing/` prefix is ever proxied — customer documents and backups
 * live in the same store and must never become publicly reachable.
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

/** Serve-time rewrite for published HTML/CSS: swap absolute Blob-CDN landing
 * URLs for the relative proxied path. Non-landing blob paths (documents…) and
 * unrelated hosts are left untouched. */
export function rewriteBlobAssetUrls(content: string): string {
  return content.replace(
    /https:\/\/[a-z0-9-]+(?:\.public)?\.blob\.vercel-storage\.com\/(landing\/[A-Za-z0-9._-]+)/g,
    (_m, path: string) => proxiedAssetUrl(path),
  );
}
