import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { documents } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { blobConfigured } from "@/lib/compliance/documents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Customer documents live in a PRIVATE Blob store, so the raw blob URL is not
// publicly reachable. This route streams the file back to an authenticated user
// (every request is already gated by the session proxy) and audits the access.
export async function GET(_req: Request, { params }: { params: Promise<{ key: string; id: string }> }) {
  try {
    const user = await requireUser();
    if (!blobConfigured()) {
      return NextResponse.json({ error: "Document storage isn't configured." }, { status: 503 });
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

    const res = await get(doc.url, { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
    if (!res || res.statusCode !== 200) return NextResponse.json({ error: "not found" }, { status: 404 });

    await audit({
      userId: user.id,
      action: "document.download",
      entity: "customer",
      entityId: doc.customerKey,
      detail: { filename: doc.filename },
    });

    const safeName = (doc.filename ?? "download").replace(/["\r\n]/g, "");
    return new Response(res.stream, {
      headers: {
        "content-type": doc.contentType ?? res.blob.contentType ?? "application/octet-stream",
        "content-disposition": `inline; filename="${safeName}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[documents] download failed:", message: "download failed" });
  }
}
