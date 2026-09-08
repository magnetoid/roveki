/** Write-actions Kaisha (the CRM copilot) can PROPOSE. Proposals are never applied by the
 * model — the user approves them, and only then does executeAction() run, going
 * through the same audited insert paths as the manual UI. */
import { getDb } from "@/db";
import { notes, tasks } from "@/db/schema";
import { addTag } from "@/lib/crm/tags";
import { audit } from "@/lib/audit";
import { NOTE_TYPE_VALUES, TASK_TYPE_VALUES, TASK_PRIORITY_VALUES } from "@/lib/crm/constants";

export type AgentAction =
  | { kind: "note"; customerKey: string; body: string; type?: string | null }
  | { kind: "task"; customerKey: string; title: string; type?: string | null; priority?: string | null; dueAt?: string | null }
  | { kind: "tag"; customerKey: string; tag: string };

export interface AgentProposal {
  id: string;
  action: AgentAction;
  label: string;
}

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

/** Validate an untrusted action payload coming back from the approve endpoint. */
export function parseAction(raw: unknown): AgentAction | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const customerKey = typeof a.customerKey === "string" ? a.customerKey.trim() : "";
  if (!customerKey) return null;
  if (a.kind === "note" && typeof a.body === "string" && a.body.trim()) {
    return { kind: "note", customerKey, body: a.body.trim().slice(0, 4000), type: typeof a.type === "string" ? a.type : null };
  }
  if (a.kind === "task" && typeof a.title === "string" && a.title.trim()) {
    return {
      kind: "task",
      customerKey,
      title: a.title.trim().slice(0, 300),
      type: typeof a.type === "string" ? a.type : null,
      priority: typeof a.priority === "string" ? a.priority : null,
      dueAt: typeof a.dueAt === "string" ? a.dueAt : null,
    };
  }
  if (a.kind === "tag" && typeof a.tag === "string" && a.tag.trim()) {
    return { kind: "tag", customerKey, tag: a.tag.trim().slice(0, 60) };
  }
  return null;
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
