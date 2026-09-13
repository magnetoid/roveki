import { NextResponse } from "next/server";
import { fileStorageConfigured, getFile, etagFor } from "@/lib/storage/files";
import { isProxyableAssetPath } from "@/lib/landing/asset-proxy";

export const dynamic = "force-dynamic";

/**
 * Public asset route: serves landing-page images from the app's own (brand)
 * domain (#19 white-label follow-up). Anonymous by design — these are images on
 * public landing pages, and the path is already on the proxy allow-list
 * (/api/public/*).
 *
 * Hard prefix lock: ONLY `landing/<file>` resolves. Customer documents and
 * backup archives sit in the same store and must never be reachable here, so
 * anything else 404s before a single byte is read. Aggressive immutable caching
 * is safe because upload filenames are UUIDs.
 *
 * It reads the file rather than proxying a CDN: the files are on a local volume
 * now, so there is no upstream to forward to.
 */

/** Content type from the extension. The store holds bytes only, and these are
 *  the five types the uploader admits (images), so the map is closed. */
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
};

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const pathname = (path ?? []).join("/");
  if (!isProxyableAssetPath(pathname) || !fileStorageConfigured()) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  try {
    const bytes = await getFile(pathname);
    if (!bytes) return NextResponse.json({ error: "not found" }, { status: 404 });

    const etag = etagFor(bytes);
    if (req.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { etag, "cache-control": "public, max-age=31536000, immutable" } });
    }

    const ext = pathname.split(".").pop()?.toLowerCase() ?? "";
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "content-length": String(bytes.length),
        etag,
        "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
        // These assets are served SAME-ORIGIN as the CRM. A landing uploader can
        // plant an SVG, and a same-origin SVG document executes its embedded
        // <script> in the app's origin on direct navigation. GitHub's
        // user-content recipe neutralises that: `sandbox` (no allow-scripts)
        // blocks script and handler execution while the image still renders;
        // `nosniff` pins the declared type. Embedding via <img>/CSS is
        // unaffected — those never run SVG script.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[public/asset] read failed:", err);
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
