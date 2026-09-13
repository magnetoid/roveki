import { NextResponse } from "next/server";
import { putFile, deleteFile } from "@/lib/storage/files";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { brandAssets } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { fileStorageConfigured } from "@/lib/compliance/documents";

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
    if (!fileStorageConfigured()) {
      return NextResponse.json(
        { error: "File storage isn't set up. Set FILE_STORAGE_DIR to a mounted volume." },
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

    // Same store as customer documents, and equally unreachable from outside —
    // assets are served back only through the authenticated download route.
    const stored = await putFile(`brand/${file.name}`, file, { addRandomSuffix: true });

    const db = await getDb();
    const [row] = await db
      .insert(brandAssets)
      .values({
        filename: file.name,
        url: stored.key,
        pathname: stored.key,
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

    if (asset.url && fileStorageConfigured()) {
      try {
        await deleteFile(asset.pathname ?? asset.url);
      } catch (e) {
        console.error("[brand/assets] file delete failed (row still removed):", e);
      }
    }
    await db.delete(brandAssets).where(eq(brandAssets.id, id));
    await audit({ userId: user.id, action: "brand.asset_delete", entity: "settings", detail: { filename: asset.filename } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[brand/assets] delete failed:" });
  }
}
