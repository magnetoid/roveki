/** The three write-actions an MCP client can apply to a customer: add a note,
 * create a task, add a tag. executeAction() goes through the same audited
 * insert paths as the manual UI, so a change made over MCP is indistinguishable
 * in the audit log from one a person made by hand — except for who made it. */
import { getDb } from "@/db";
import { notes, tasks } from "@/db/schema";
import { addTag } from "@/lib/crm/tags";
import { audit } from "@/lib/audit";
import { NOTE_TYPE_VALUES, TASK_TYPE_VALUES, TASK_PRIORITY_VALUES } from "@/lib/crm/constants";

export type AgentAction =
  | { kind: "note"; customerKey: string; body: string; type?: string | null }
  | { kind: "task"; customerKey: string; title: string; type?: string | null; priority?: string | null; dueAt?: string | null }
  | { kind: "tag"; customerKey: string; tag: string };

/** One line saying what an action does — the audit detail and the reply. */
export function describeAction(a: AgentAction): string {
  if (a.kind === "note") {
    const t = a.type && a.type !== "note" ? `${a.type} ` : "";
    return `Add a ${t}note to ${a.customerKey}`;
  }
  if (a.kind === "task") {
    return `Create task “${a.title}” for ${a.customerKey}${a.dueAt ? ` (due ${a.dueAt.slice(0, 10)})` : ""}`;
  }
  return `Tag ${a.customerKey} as “${a.tag}”`;
}

export async function executeAction(a: AgentAction, userId: number): Promise<{ ok: boolean; detail?: string; error?: string }> {
  const db = await getDb();

  if (a.kind === "note") {
    const type = a.type && NOTE_TYPE_VALUES.includes(a.type) ? a.type : "note";
    const [c] = await db.insert(notes).values({ customerKey: a.customerKey, authorId: userId, type, body: a.body }).returning();
    await audit({ userId, action: "note.create", entity: "note", entityId: c.id, detail: { customerKey: a.customerKey, type, via: "agent" } });
    return { ok: true, detail: describeAction(a) };
  }

  if (a.kind === "task") {
    const type = a.type && TASK_TYPE_VALUES.includes(a.type) ? a.type : "follow_up";
    const priority = a.priority && TASK_PRIORITY_VALUES.includes(a.priority) ? a.priority : "normal";
    const due = a.dueAt ? new Date(a.dueAt) : null;
    const [c] = await db
      .insert(tasks)
      .values({
        customerKey: a.customerKey,
        title: a.title,
        type,
        priority,
        status: "open",
        dueAt: due && !Number.isNaN(due.getTime()) ? due : null,
        assignedUserId: userId,
        createdBy: userId,
      })
      .returning();
    await audit({ userId, action: "task.create", entity: "task", entityId: c.id, detail: { customerKey: a.customerKey, type, priority, via: "agent" } });
    return { ok: true, detail: describeAction(a) };
  }

  await addTag(a.customerKey, a.tag, userId);
  await audit({ userId, action: "tag.add", entity: "customer", entityId: a.customerKey, detail: { tag: a.tag, via: "agent" } });
  return { ok: true, detail: describeAction(a) };
}
