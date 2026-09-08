import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { brandAssets } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { blobConfigured } from "@/lib/compliance/documents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Brand assets live in the PRIVATE Blob store; this streams them back to any
// signed-in user (previews in Settings → Brand, reuse in templates later).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
    if (!blobConfigured()) {
      return NextResponse.json({ error: "File storage isn't configured." }, { status: 503 });
    }
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [asset] = await db.select().from(brandAssets).where(eq(brandAssets.id, id)).limit(1);
    if (!asset || !asset.url) return NextResponse.json({ error: "not found" }, { status: 404 });

    const res = await get(asset.url, { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
    if (!res || res.statusCode !== 200) return NextResponse.json({ error: "not found" }, { status: 404 });

    const safeName = (asset.filename ?? "download").replace(/["\r\n]/g, "");
    return new Response(res.stream, {
      headers: {
        "content-type": asset.contentType ?? res.blob.contentType ?? "application/octet-stream",
        "content-disposition": `inline; filename="${safeName}"`,
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] download failed:" });
  }
}
