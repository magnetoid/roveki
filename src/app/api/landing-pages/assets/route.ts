import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { blobConfigured } from "@/lib/compliance/documents";
import { proxiedAssetUrl } from "@/lib/landing/asset-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Upload a landing-page image to Vercel Blob and return its public URL, for the
 * designer's asset manager. Graceful-off: without Blob the editor keeps inline
 * data-URLs (so a page still works, just heavier). sales+. */
export async function POST(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    if (!blobConfigured()) {
      return NextResponse.json({ error: "Connect Vercel Blob (Settings → Connectors) to upload images." }, { status: 400 });
    }
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "No file" }, { status: 400 });
    if (!file.type.startsWith("image/")) return NextResponse.json({ error: "Images only" }, { status: 400 });
    if (file.size > 8 * 1024 * 1024) return NextResponse.json({ error: "Image too large (max 8 MB)" }, { status: 400 });

    const ext = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "img";
    const pathname = `landing/${randomUUID()}.${ext}`;
    await put(pathname, file, {
      access: "public",
      contentType: file.type,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    // Return the RELATIVE proxied path, not the Blob-CDN URL: the image then
    // serves from whatever domain hosts the page (the brand domain on published
    // landing pages) and survives any future domain change (#19 follow-up).
    return NextResponse.json({ url: proxiedAssetUrl(pathname) });
  } catch (err) {
    return handleApiError(err, { tag: "[landing-pages] asset upload failed:", message: "upload failed" });
  }
}
