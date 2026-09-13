import { NextResponse } from "next/server";
import { getFile, etagFor } from "@/lib/storage/files";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { documents } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { fileStorageConfigured } from "@/lib/compliance/documents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Customer documents are not reachable from anywhere public — the asset proxy
// serves the landing/ prefix only. This route hands the file to an authenticated
// user (every request is already gated by the session proxy) and audits the read.
export async function GET(_req: Request, { params }: { params: Promise<{ key: string; id: string }> }) {
  try {
    const user = await requireUser();
    if (!fileStorageConfigured()) {
      return NextResponse.json({ error: "Document storage isn't set up." }, { status: 503 });
    }
    const { key, id } = await params;
    const customerKey = decodeURIComponent(key);
    const docId = Number(id);
    if (!Number.isInteger(docId)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [doc] = await db.select().from(documents).where(eq(documents.id, docId)).limit(1);
    // The document must belong to the customer in the URL — don't let a serial
    // id be walked to read another customer's private files.
    if (!doc || !doc.url || doc.customerKey !== customerKey) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }

    const bytes = await getFile(doc.pathname ?? doc.url);
    if (!bytes) return NextResponse.json({ error: "not found" }, { status: 404 });

    await audit({
      userId: user.id,
      action: "document.download",
      entity: "customer",
      entityId: doc.customerKey,
      detail: { filename: doc.filename },
    });

    const safeName = (doc.filename ?? "download").replace(/["\r\n]/g, "");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": doc.contentType ?? "application/octet-stream",
        "content-disposition": `inline; filename="${safeName}"`,
        "content-length": String(bytes.length),
        etag: etagFor(bytes),
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[documents] download failed:", message: "download failed" });
  }
}
