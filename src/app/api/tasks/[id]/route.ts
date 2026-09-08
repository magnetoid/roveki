import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { tasks } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { notifySafe } from "@/lib/messaging/notify";

export const dynamic = "force-dynamic";

const STATUSES = ["open", "completed", "cancelled"];
const PRIORITIES = ["low", "normal", "high"];

const patchTaskSchema = z.object({
  status: z.string().optional(),
  assignedUserId: z.number().nullish(),
  watchers: z.array(z.number()).optional(),
  title: z.string().optional(),
  dueAt: z.string().nullish(),
  priority: z.string().optional(),
  body: z.string().nullish(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    const parsed = await parseBody(req, patchTaskSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (b.status && STATUSES.includes(b.status)) {
      set.status = b.status;
      set.completedAt = b.status === "completed" ? new Date() : null;
    }
    if ("assignedUserId" in b) {
      set.assignedUserId = b.assignedUserId ? Number(b.assignedUserId) : null;
    }
    if (Array.isArray(b.watchers)) {
      set.watchers = [...new Set(b.watchers.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))];
    }
    // Inline task edits (e.g. from the calendar). A blank title is rejected;
    // an invalid date is ignored rather than clearing the due date by accident.
    if (typeof b.title === "string") {
      const t = b.title.trim();
      if (!t) return NextResponse.json({ error: "Title can't be empty" }, { status: 400 });
      set.title = t.slice(0, 500);
    }
    if ("dueAt" in b) {
      if (b.dueAt === null) set.dueAt = null;
      else if (typeof b.dueAt === "string") {
        const d = new Date(b.dueAt);
        if (!Number.isNaN(d.getTime())) set.dueAt = d;
      }
    }
    if (b.priority && PRIORITIES.includes(b.priority)) set.priority = b.priority;
    if ("body" in b) set.body = typeof b.body === "string" && b.body.trim() ? b.body.trim() : null;

    const db = await getDb();
    const [before] = await db
      .select({
        assignedUserId: tasks.assignedUserId,
        createdBy: tasks.createdBy,
        status: tasks.status,
      })
      .from(tasks)
      .where(eq(tasks.id, id))
      .limit(1);
    if (!before) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Ownership: admins/managers can act on any task; everyone else may only
    // modify a task they own (assignee or creator). Without this, any signed-in
    // user could complete/reassign any task by walking the serial id.
    const privileged = user.role === "admin" || user.role === "manager";
    const owns = before.assignedUserId === user.id || before.createdBy === user.id;
    if (!privileged && !owns) return NextResponse.json({ error: "You can only edit tasks assigned to you." }, { status: 403 });

    const [updated] = await db.update(tasks).set(set).where(eq(tasks.id, id)).returning();
    if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });

    await audit({ userId: user.id, action: "task.update", entity: "task", entityId: id, detail: set });

    // Reassignment: tell the new assignee — unless they did it themselves. Never break the update.
    const newAssignee = updated.assignedUserId;
    if (newAssignee && newAssignee !== user.id && newAssignee !== before?.assignedUserId) {
      await notifySafe([newAssignee], {
        type: "task_assigned",
        title: `Task assigned to you: ${updated.title}`,
        body: `${user.name?.trim() || user.email} assigned this task to you.`,
        href: updated.customerKey ? `/contacts/${encodeURIComponent(updated.customerKey)}` : "/dashboard",
        // Stated rather than left to the href fallback: the task TITLE is the
        // part that names a person, and it survives whatever the href does.
        about: updated.customerKey ?? null,
      });
    }

    // Completion: notify the watchers once, on the open→completed transition
    // (never the person who completed it). Best-effort; never breaks the update.
    if (set.status === "completed" && before.status !== "completed") {
      const watchers = (updated.watchers ?? []).filter((w) => w && w !== user.id);
      if (watchers.length) {
        await notifySafe(watchers, {
          type: "task_completed",
          title: `Task completed: ${updated.title}`,
          body: `${user.name?.trim() || user.email} completed a task you're watching.`,
          href: updated.customerKey ? `/contacts/${encodeURIComponent(updated.customerKey)}` : "/dashboard",
          about: updated.customerKey ?? null,
        });
      }
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
