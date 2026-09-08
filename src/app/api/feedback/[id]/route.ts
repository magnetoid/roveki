import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { feedback } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { notifySafe } from "@/lib/messaging/notify";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const STATUSES = ["open", "in_progress", "done", "dismissed"] as const;

const patchSchema = z
  .object({
    status: z.custom<string>().optional(), // route allowlists against STATUSES itself
    adminNote: z.unknown().optional(), // route coerces via String(...) / null itself
  })
  .passthrough();

/** Admin: update a feedback item's processing status / note. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const set: { status?: string; adminNote?: string | null } = {};
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status as (typeof STATUSES)[number])) {
        return NextResponse.json({ error: "bad status" }, { status: 400 });
      }
      set.status = b.status;
    }
    if (b.adminNote !== undefined) set.adminNote = b.adminNote ? String(b.adminNote).slice(0, 2000) : null;
    if (Object.keys(set).length === 0) return NextResponse.json({ error: "nothing to update" }, { status: 400 });

    const db = await getDb();
    const [row] = await db
      .update(feedback)
      .set(set)
      .where(eq(feedback.id, id))
      .returning({
        id: feedback.id,
        userId: feedback.userId,
        type: feedback.type,
        body: feedback.body,
        adminNote: feedback.adminNote,
        page: feedback.page,
      });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    await audit({ userId: admin.id, action: "feedback.update", entity: "feedback", entityId: id, detail: set });

    // Close the loop: tell the reporter when their feedback is resolved or
    // dismissed, with the admin's note if there is one. (Not for self-reports.)
    if ((set.status === "done" || set.status === "dismissed") && row.userId !== admin.id) {
      const note = row.adminNote?.trim();
      await notifySafe([row.userId], {
        type: "feedback_update",
        title: `Your ${row.type} feedback was ${set.status === "done" ? "resolved" : "dismissed"}`,
        body: note ? note.slice(0, 160) : row.body.slice(0, 120),
        href: row.page ?? null,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/feedback] update failed:" });
  }
}
