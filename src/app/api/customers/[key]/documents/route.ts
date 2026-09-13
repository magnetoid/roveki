import { NextResponse } from "next/server";
import { putFile, deleteFile } from "@/lib/storage/files";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { documents } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { fileStorageConfigured } from "@/lib/compliance/documents";
import { DOCUMENT_TYPE_VALUES } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    if (!fileStorageConfigured()) {
      return NextResponse.json(
        { error: "Document storage isn't set up. Set FILE_STORAGE_DIR to a mounted volume." },
        { status: 503 },
      );
    }
    const customerKey = decodeURIComponent((await params).key);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }
    if (file.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "File too large (max 25MB)." }, { status: 400 });
    }
    const typeRaw = form.get("type");
    const type = typeof typeRaw === "string" && DOCUMENT_TYPE_VALUES.includes(typeRaw) ? typeRaw : null;

    // Nothing under customers/ is reachable from the public asset proxy, which
    // allow-lists the landing/ prefix and nothing else. These are served back
    // only through the authenticated download route below — they are PII.
    const stored = await putFile(`customers/${encodeURIComponent(customerKey)}/${file.name}`, file, {
      addRandomSuffix: true,
    });

    const db = await getDb();
    const [row] = await db
      .insert(documents)
      .values({
        customerKey,
        filename: file.name,
        url: stored.key,
        pathname: stored.key,
        size: file.size,
        contentType: file.type || null,
        type,
        uploadedBy: user.id,
      })
      .returning();

    await audit({ userId: user.id, action: "document.upload", entity: "customer", entityId: customerKey, detail: { filename: file.name, type } });
    return NextResponse.json({ ok: true, id: row.id });
  } catch (err) {
    return handleApiError(err, { tag: "[documents] upload failed:", message: "upload failed" });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    // The document must belong to the customer in the URL (don't let a serial id
    // delete another customer's file).
    if (!doc || doc.customerKey !== customerKey) return NextResponse.json({ error: "not found" }, { status: 404 });

    if (doc.url && fileStorageConfigured()) {
      try {
        await deleteFile(doc.pathname ?? doc.url);
      } catch (e) {
        console.error("[documents] blob delete failed:", e);
      }
    }
    await db.delete(documents).where(eq(documents.id, id));
    await audit({ userId: user.id, action: "document.delete", entity: "customer", entityId: doc.customerKey, detail: { filename: doc.filename } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
