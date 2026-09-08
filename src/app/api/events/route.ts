import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { audit } from "@/lib/audit";
import { createEvent, EventValidationError, type EventInput } from "@/lib/crm/events";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Whole-body cast (createEvent validates via EventValidationError); mirror it as-is.
const createSchema = z.custom<EventInput>();

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const created = await createEvent(
      {
        title: b.title,
        kind: b.kind,
        customerKey: b.customerKey ?? null,
        ownerId: b.ownerId != null ? Number(b.ownerId) : undefined,
        startsAt: b.startsAt,
        endsAt: b.endsAt ?? null,
        location: b.location ?? null,
        notes: b.notes ?? null,
        visibility: b.visibility,
      },
      user.id,
    );

    await audit({
      userId: user.id,
      action: "event.create",
      entity: "event",
      entityId: created.id,
      detail: { title: created.title, kind: created.kind, startsAt: created.startsAt, customerKey: created.customerKey },
    });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    if (err instanceof EventValidationError) return NextResponse.json({ error: err.message }, { status: 400 });
    return handleApiError(err, { tag: "[events] create failed:" });
  }
}
