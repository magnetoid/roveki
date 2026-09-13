import { NextResponse } from "next/server";
import { getFile, etagFor } from "@/lib/storage/files";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { brandAssets } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { fileStorageConfigured } from "@/lib/compliance/documents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Brand assets are not publicly reachable; this hands them back to any signed-in
// user (previews in Settings → Brand, reuse in templates later).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
    if (!fileStorageConfigured()) {
      return NextResponse.json({ error: "File storage isn't set up." }, { status: 503 });
    }
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [asset] = await db.select().from(brandAssets).where(eq(brandAssets.id, id)).limit(1);
    if (!asset || !asset.url) return NextResponse.json({ error: "not found" }, { status: 404 });

    const bytes = await getFile(asset.pathname ?? asset.url);
    if (!bytes) return NextResponse.json({ error: "not found" }, { status: 404 });

    const safeName = (asset.filename ?? "download").replace(/["\r\n]/g, "");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": asset.contentType ?? "application/octet-stream",
        "content-disposition": `inline; filename="${safeName}"`,
        "content-length": String(bytes.length),
        etag: etagFor(bytes),
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] download failed:" });
  }
}
