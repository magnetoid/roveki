import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { deleteEvent, getEvent, updateEvent, EventValidationError, type EventInput } from "@/lib/crm/events";
import type { User, CalendarEventRow } from "@/db/schema";

export const dynamic = "force-dynamic";

// Whole-body cast (updateEvent validates via EventValidationError); mirror it as-is.
const patchSchema = z.custom<EventInput>();

/** Edit/delete is limited to the creator, the assigned owner, or an admin. */
function canManage(user: User, event: CalendarEventRow): boolean {
  return event.createdBy === user.id || event.ownerId === user.id || user.role === "admin";
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const existing = await getEvent(id);
    if (!existing) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!canManage(user, existing)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const updated = await updateEvent(id, b);
    if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });

    await audit({
      userId: user.id,
      action: "event.update",
      entity: "event",
      entityId: id,
      detail: { title: updated.title, kind: updated.kind, startsAt: updated.startsAt },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof EventValidationError) return NextResponse.json({ error: err.message }, { status: 400 });
    return handleApiError(err, { tag: "[events] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const existing = await getEvent(id);
    if (!existing) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!canManage(user, existing)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

    await deleteEvent(id);
    await audit({ userId: user.id, action: "event.delete", entity: "event", entityId: id, detail: { title: existing.title } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[events] delete failed:" });
  }
}
