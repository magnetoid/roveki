import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { tasks } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { notifySafe } from "@/lib/messaging/notify";
import { TASK_TYPE_VALUES, TASK_PRIORITY_VALUES } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";

const createTaskSchema = z
  .object({
    title: z.unknown().optional(), // route coerces via String(b.title ?? "")
    type: z.string().optional(),
    priority: z.string().optional(),
    dueAt: z.string().nullable().optional(),
    assignedUserId: z.unknown().optional(), // number | null; route coerces via Number(...)
    body: z.string().optional(),
    watchers: z.unknown().optional(), // route Array.isArray-checks + coerces each entry
  })
  .passthrough();

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createTaskSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const title = String(b.title ?? "").trim();
    if (!title) return NextResponse.json({ error: "Task title is required." }, { status: 400 });

    const type = b.type && TASK_TYPE_VALUES.includes(b.type) ? b.type : "follow_up";
    const priority = b.priority && TASK_PRIORITY_VALUES.includes(b.priority) ? b.priority : "normal";
    const due = b.dueAt ? new Date(b.dueAt) : null;
    const watchers = Array.isArray(b.watchers)
      ? [...new Set(b.watchers.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))]
      : [];

    const db = await getDb();
    const [created] = await db
      .insert(tasks)
      .values({
        customerKey,
        title,
        type,
        priority,
        status: "open",
        dueAt: due && !Number.isNaN(due.getTime()) ? due : null,
        assignedUserId: b.assignedUserId ? Number(b.assignedUserId) : user.id,
        watchers,
        createdBy: user.id,
        body: b.body?.trim() || null,
      })
      .returning();

    await audit({
      userId: user.id,
      action: "task.create",
      entity: "task",
      entityId: created.id,
      detail: { customerKey, type, priority },
    });

    // Tell the assignee — unless they created it themselves. Never break the create.
    if (created.assignedUserId && created.assignedUserId !== user.id) {
      await notifySafe([created.assignedUserId], {
        type: "task_assigned",
        title: `Task assigned to you: ${title}`,
        body: `${user.name?.trim() || user.email} assigned you a ${priority} priority task.`,
        href: `/contacts/${encodeURIComponent(customerKey)}`,
      });
    }
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[tasks] create failed:" });
  }
}
