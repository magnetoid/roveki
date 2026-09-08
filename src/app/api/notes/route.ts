import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { listAllNotes, createNote } from "@/lib/crm/notes";
import { notifyNoteMentions } from "@/lib/messaging/mentions";
import { NOTE_TYPE_VALUES } from "@/lib/crm/constants";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const ENTITY_TYPES = ["contact", "deal", "company", "automation"] as const;

const createNoteSchema = z.object({
  entityType: z.string().nullish(),
  entityId: z.string().nullish(),
  type: z.string().optional(),
  body: z.string().trim().min(1, "Note body is required."),
  pinned: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  followUpAt: z.string().nullish(),
});

/** Global note list for /notes — viewer-scoped (personal notes only to their author). */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const scope = url.searchParams.get("scope") === "mine" ? "mine" : "all";
    const entityType = url.searchParams.get("entityType") || undefined;
    const q = url.searchParams.get("q") || undefined;
    const items = await listAllNotes(
      { userId: user.id, isAdmin: user.role === "admin", role: user.role },
      { scope, entityType, q },
    );
    return NextResponse.json({ notes: items });
  } catch (err) {
    return handleApiError(err, { tag: "[api/notes] list failed:" });
  }
}

/** Create a note attached to any entity (or standalone). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, createNoteSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const body = b.body;

    const entityType =
      b.entityType && (ENTITY_TYPES as readonly string[]).includes(b.entityType)
        ? (b.entityType as (typeof ENTITY_TYPES)[number])
        : null;
    const entityId = entityType ? String(b.entityId ?? "").trim() || null : null;
    if (entityType && !entityId) {
      return NextResponse.json({ error: "Pick what to attach the note to." }, { status: 400 });
    }

    const type = b.type && NOTE_TYPE_VALUES.includes(b.type) ? b.type : "note";
    const fu = b.followUpAt ? new Date(b.followUpAt) : null;

    const id = await createNote({
      authorId: user.id,
      entityType,
      entityId,
      type,
      body,
      pinned: !!b.pinned,
      isPrivate: !!b.isPrivate,
      followUpAt: fu && !Number.isNaN(fu.getTime()) ? fu : null,
    });
    // @mentions → bell + staff push. Skipped for private notes: they're
    // author-only, so the notification would point at an unreadable note.
    if (!b.isPrivate) {
      const HREF: Record<string, (e: string) => string> = {
        contact: (e) => `/contacts/${encodeURIComponent(e)}`,
        deal: (e) => `/deals/${encodeURIComponent(e)}`,
        company: (e) => `/companies/${encodeURIComponent(e)}`,
        automation: (e) => `/automation/${encodeURIComponent(e)}`,
      };
      await notifyNoteMentions({
        authorId: user.id,
        authorName: user.name,
        body,
        href: entityType && entityId ? HREF[entityType](entityId) : "/notes",
        // A contact note's entityId IS the customer key. A deal/company note is
        // filed against an organisation rather than a person, so there is no key
        // to claim here — passing one would be a guess, and a wrong key is worse
        // than none for erasure.
        about: entityType === "contact" ? entityId : null,
      });
    }
    await audit({ userId: user.id, action: "note.create", entity: "note", entityId: id, detail: { entityType, entityId, type } });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err, { tag: "[api/notes] create failed:" });
  }
}
