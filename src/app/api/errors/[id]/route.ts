import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { errorLogs } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const STATUSES = ["new", "seen", "resolved"] as const;

const patchSchema = z
  .object({
    status: z.custom<string>().optional(), // route allowlists against STATUSES itself
  })
  .passthrough();

/** Admin: move an error through its triage status. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!STATUSES.includes(b.status as (typeof STATUSES)[number])) {
      return NextResponse.json({ error: "bad status" }, { status: 400 });
    }

    const db = await getDb();
    const [row] = await db
      .update(errorLogs)
      .set({ status: b.status })
      .where(eq(errorLogs.id, id))
      .returning({ id: errorLogs.id });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    await audit({ userId: admin.id, action: "error_log.update", entity: "error_log", entityId: id, detail: { status: b.status } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/errors] update failed:" });
  }
}

/** Admin: delete one error row. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });

    const db = await getDb();
    const [row] = await db.delete(errorLogs).where(eq(errorLogs.id, id)).returning({ id: errorLogs.id });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    await audit({ userId: admin.id, action: "error_log.delete", entity: "error_log", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/errors] delete failed:" });
  }
}
