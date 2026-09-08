import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerSamples } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createSampleSchema = z
  .object({
    product: z.unknown().optional(), // route coerces via String(b.product ?? "")
    sentAt: z.string().nullable().optional(),
    note: z.string().nullable().optional(),
  })
  .passthrough();

const updateSampleSchema = z
  .object({ converted: z.unknown().optional() }) // route coerces via !!b.converted
  .passthrough();

/** Log a sample sent to this customer (§23). */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createSampleSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const product = String(b.product ?? "").trim();
    if (!product) return NextResponse.json({ error: "Product is required." }, { status: 400 });
    const sent = b.sentAt ? new Date(b.sentAt) : new Date();

    const db = await getDb();
    const [row] = await db
      .insert(customerSamples)
      .values({
        customerKey,
        product,
        sentAt: Number.isNaN(sent.getTime()) ? new Date() : sent,
        sentBy: user.id,
        note: b.note?.trim() || null,
      })
      .returning();
    await audit({ userId: user.id, action: "sample.create", entity: "customer", entityId: customerKey, detail: { product } });
    return NextResponse.json({ ok: true, id: row.id });
  } catch (err) {
    return handleApiError(err, { tag: "[samples] create failed:" });
  }
}

/** Toggle a sample's converted flag (§23). */
export async function PATCH(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    const parsed = await parseBody(req, updateSampleSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const converted = !!b.converted;

    const db = await getDb();
    await db
      .update(customerSamples)
      .set({ converted, convertedAt: converted ? new Date() : null })
      .where(and(eq(customerSamples.id, id), eq(customerSamples.customerKey, customerKey)));
    await audit({ userId: user.id, action: "sample.update", entity: "customer", entityId: customerKey, detail: { id, converted } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[samples] update failed:" });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

    const db = await getDb();
    await db.delete(customerSamples).where(and(eq(customerSamples.id, id), eq(customerSamples.customerKey, customerKey)));
    await audit({ userId: user.id, action: "sample.delete", entity: "customer", entityId: customerKey, detail: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[samples] delete failed:" });
  }
}
