import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerTraining } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createTrainingSchema = z
  .object({
    course: z.unknown().optional(), // route coerces via String(b.course ?? "")
    completedAt: z.string().nullable().optional(),
    allowedProducts: z.string().nullable().optional(),
    note: z.string().nullable().optional(),
  })
  .passthrough();

/** Record a completed training for this customer (§23). */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createTrainingSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const course = String(b.course ?? "").trim();
    if (!course) return NextResponse.json({ error: "Course is required." }, { status: 400 });
    const completed = b.completedAt ? new Date(b.completedAt) : new Date();

    const db = await getDb();
    const [row] = await db
      .insert(customerTraining)
      .values({
        customerKey,
        course,
        completedAt: Number.isNaN(completed.getTime()) ? new Date() : completed,
        allowedProducts: b.allowedProducts?.trim() || null,
        note: b.note?.trim() || null,
        createdBy: user.id,
      })
      .returning();
    await audit({ userId: user.id, action: "training.create", entity: "customer", entityId: customerKey, detail: { course } });
    return NextResponse.json({ ok: true, id: row.id });
  } catch (err) {
    return handleApiError(err, { tag: "[training] create failed:" });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

    const db = await getDb();
    await db.delete(customerTraining).where(and(eq(customerTraining.id, id), eq(customerTraining.customerKey, customerKey)));
    await audit({ userId: user.id, action: "training.delete", entity: "customer", entityId: customerKey, detail: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[training] delete failed:" });
  }
}
