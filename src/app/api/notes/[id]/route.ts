import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { notes } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    pinned: z.unknown().optional(), // route typeof-guards (only applied when boolean)
    body: z.unknown().optional(), // route typeof-guards + trims (only applied when non-blank string)
  })
  .passthrough();

async function loadOwned(id: number, userId: number, role: string) {
  const db = await getDb();
  const [note] = await db.select().from(notes).where(eq(notes.id, id)).limit(1);
  if (!note) return { error: NextResponse.json({ error: "not found" }, { status: 404 }) };
  if (note.authorId !== userId && role !== "admin") {
    return { error: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { note, db };
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const { error, db } = await loadOwned(id, user.id, user.role);
    if (error) return error;

    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof b.pinned === "boolean") set.pinned = b.pinned;
    if (typeof b.body === "string" && b.body.trim()) set.body = b.body.trim();

    await db!.update(notes).set(set).where(eq(notes.id, id));
    await audit({ userId: user.id, action: "note.update", entity: "note", entityId: id, detail: set });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const { error, db } = await loadOwned(id, user.id, user.role);
    if (error) return error;
    await db!.delete(notes).where(eq(notes.id, id));
    await audit({ userId: user.id, action: "note.delete", entity: "note", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
