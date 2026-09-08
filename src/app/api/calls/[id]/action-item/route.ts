import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { getDb } from "@/db";
import { tasks } from "@/db/schema";
import { getCallById } from "@/lib/calls/calls";
import { markActionItemTask } from "@/lib/calls/call-insights";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const actionItemSchema = z
  .object({
    index: z.unknown().optional(), // route coerces via Number(b.index) + hand-validates
  })
  .passthrough();

/** Turn one extracted action item into a real task (human-approved click). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const id = Number((await params).id);
    const parsed = await parseBody(req, actionItemSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const index = Number(b.index);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(index) || index < 0) {
      return NextResponse.json({ error: "invalid input" }, { status: 400 });
    }

    const call = await getCallById(id);
    const item = call?.aiActionItems?.[index];
    if (!call || !item) return NextResponse.json({ error: "Action item not found." }, { status: 404 });
    if (item.taskId) return NextResponse.json({ ok: true, taskId: item.taskId, already: true });

    const dueAt = new Date(Date.now() + item.dueInDays * 86_400_000);
    const db = await getDb();
    const [created] = await db
      .insert(tasks)
      .values({
        customerKey: call.customerKey,
        title: item.title,
        type: "follow_up",
        priority: item.priority,
        dueAt,
        assignedUserId: user.id,
        body: `From call #${call.id}${call.aiSummary ? ` — ${call.aiSummary}` : ""}`,
        createdBy: user.id,
      })
      .returning({ id: tasks.id });

    const effective = await markActionItemTask(id, index, created.id);
    if (effective !== created.id) {
      // A concurrent click already linked a task to this item — drop our dup.
      await db.delete(tasks).where(eq(tasks.id, created.id));
      return NextResponse.json({ ok: true, taskId: effective, already: true });
    }
    await audit({
      userId: user.id,
      action: "call.action_item.task",
      entity: "call",
      entityId: id,
      detail: { index, taskId: created.id, title: item.title },
    });
    return NextResponse.json({ ok: true, taskId: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[calls/action-item] failed:" });
  }
}
