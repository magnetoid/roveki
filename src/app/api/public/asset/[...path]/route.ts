import { NextResponse } from "next/server";
import { blobConfigured } from "@/lib/compliance/documents";
import { isProxyableAssetPath } from "@/lib/landing/asset-proxy";

export const dynamic = "force-dynamic";

/**
 * Public asset proxy: serves landing-page images from the app's own (brand)
 * domain instead of the vendor Blob-CDN URL (#19 white-label follow-up).
 * Anonymous by design — these are images on public landing pages; the path is
 * already on the proxy allow-list (/api/public/*).
 *
 * Hard prefix lock: ONLY `landing/<file>` resolves. Customer documents and
 * backup archives share the Blob store and must never be reachable here —
 * anything else 404s before any storage access. Landing uploads are
 * access:"public", so the origin fetch is a plain CDN GET against the store
 * host (derived from the RW token's embedded store id — no SDK round-trip).
 * Aggressive immutable caching (filenames are UUIDs) keeps Vercel's edge
 * serving repeats, so function egress is a near-one-time cost per asset.
 */

/** The public CDN base for this Blob store, from the RW token's store id. */
function publicBlobBase(): string | null {
  const token = process.env.BLOB_READ_WRITE_TOKEN ?? "";
  const m = token.match(/^vercel_blob_rw_([A-Za-z0-9]+)_/);
  return m ? `https://${m[1].toLowerCase()}.public.blob.vercel-storage.com` : null;
}

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const pathname = (path ?? []).join("/");
  if (!isProxyableAssetPath(pathname)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const base = blobConfigured() ? publicBlobBase() : null;
  if (!base) return NextResponse.json({ error: "not found" }, { status: 404 });

  try {
    const upstream = await fetch(`${base}/${pathname}`);
    if (!upstream.ok || !upstream.body) return NextResponse.json({ error: "not found" }, { status: 404 });

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
        // These assets are now served SAME-ORIGIN as the CRM (they used to come
        // off the cross-origin Blob CDN). A landing uploader can plant an SVG,
        // and a same-origin SVG document executes its embedded <script> in the
        // app's origin on direct navigation. GitHub's user-content recipe
        // neutralises that: `sandbox` (no allow-scripts) blocks script/handler
        // execution while the image still renders; `nosniff` pins the declared
        // type. Embedding via <img>/CSS is unaffected — those never run SVG script.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[public/asset] proxy failed:", err);
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
