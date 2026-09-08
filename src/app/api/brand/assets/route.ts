import { NextResponse } from "next/server";
import { put, del } from "@vercel/blob";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { brandAssets } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { blobConfigured } from "@/lib/compliance/documents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.managerUp);
    const db = await getDb();
    const rows = await db.select().from(brandAssets).orderBy(desc(brandAssets.createdAt));
    return NextResponse.json({ assets: rows });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] list failed:" });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    if (!blobConfigured()) {
      return NextResponse.json(
        { error: "File storage isn't configured. Set BLOB_READ_WRITE_TOKEN." },
        { status: 503 },
      );
    }
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: "File too large (max 10MB)." }, { status: 400 });
    }

    // Same private store as customer documents — assets are served back only
    // through the authenticated download route.
    const blob = await put(`brand/${file.name}`, file, {
      access: "private",
      addRandomSuffix: true,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });

    const db = await getDb();
    const [row] = await db
      .insert(brandAssets)
      .values({
        filename: file.name,
        url: blob.url,
        pathname: blob.pathname,
        size: file.size,
        contentType: file.type || null,
        uploadedBy: user.id,
      })
      .returning();

    await audit({ userId: user.id, action: "brand.asset_upload", entity: "settings", detail: { filename: file.name } });
    return NextResponse.json({ ok: true, asset: row });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] upload failed:", message: "upload failed" });
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [asset] = await db.select().from(brandAssets).where(eq(brandAssets.id, id)).limit(1);
    if (!asset) return NextResponse.json({ error: "not found" }, { status: 404 });

    if (asset.url && blobConfigured()) {
      try {
        await del(asset.url, { token: process.env.BLOB_READ_WRITE_TOKEN });
      } catch (e) {
        console.error("[brand/assets] blob delete failed (row still removed):", e);
      }
    }
    await db.delete(brandAssets).where(eq(brandAssets.id, id));
    await audit({ userId: user.id, action: "brand.asset_delete", entity: "settings", detail: { filename: asset.filename } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] delete failed:" });
  }
}
