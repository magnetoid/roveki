import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { notes } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { notifyNoteMentions } from "@/lib/messaging/mentions";
import { NOTE_TYPE_VALUES } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";

const createNoteSchema = z.object({
  body: z.string().trim().min(1, "Note body is required."),
  type: z.string().optional(),
  pinned: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  followUpAt: z.string().nullish(),
});

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createNoteSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const body = b.body;
    const type = b.type && NOTE_TYPE_VALUES.includes(b.type) ? b.type : "note";
    const fu = b.followUpAt ? new Date(b.followUpAt) : null;

    const db = await getDb();
    const [created] = await db
      .insert(notes)
      .values({
        customerKey,
        authorId: user.id,
        type,
        body,
        pinned: !!b.pinned,
        isPrivate: !!b.isPrivate,
        followUpAt: fu && !Number.isNaN(fu.getTime()) ? fu : null,
      })
      .returning();

    // @mentions → bell + staff push (skipped for private notes — author-only).
    if (!b.isPrivate) {
      await notifyNoteMentions({
        authorId: user.id,
        authorName: user.name,
        body,
        href: `/contacts/${encodeURIComponent(customerKey)}`,
        entityLabel: customerKey,
        about: customerKey,
      });
    }
    await audit({
      userId: user.id,
      action: "note.create",
      entity: "note",
      entityId: created.id,
      detail: { customerKey, type },
    });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[notes] create failed:" });
  }
}
