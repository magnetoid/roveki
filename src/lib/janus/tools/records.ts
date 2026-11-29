/** Orders, tasks, notes and tags: reading them, the ordinary writes, and the
 * risky ones (deleting, and tagging many customers at once). */
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { notes, tasks } from "@/db/schema";
import { audit } from "@/lib/audit";
import { addTag, removeTag } from "@/lib/crm/tags";
import { listOrders } from "@/lib/crm/orders";
import { NOTE_TYPE_VALUES, TASK_PRIORITY_VALUES, TASK_TYPE_VALUES } from "@/lib/crm/constants";
import { requireCustomer } from "./customers";
import { defineTool, ToolRefusal, type ToolContext } from "./types";

/** Every change Janus makes is audited under Janus, marked as its own, and — when
 * a person approved it — says who. */
const by = (ctx: ToolContext) => ({ via: "janus", ...(ctx.approvedBy ? { approvedBy: ctx.approvedBy } : {}) });
const customer = (a: { customerKey: string }) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey });
const tagShape = z.string().trim().min(1).max(60);

/* --------------------------------- reads --------------------------------- */

export const listOrdersTool = defineTool({
  name: "list_orders",
  title: "Orders",
  description: "Recent store orders, newest first, optionally for one customer (by customerKey) or one status. Read-only: Roveki never changes the store.",
  risk: "read",
  input: {
    customerKey: z.string().max(200).optional(),
    status: z.string().max(40).optional(),
    limit: z.number().int().min(1).max(25).optional(),
  },
  example: { customerKey: "ana@example.com", limit: 5 },
  summarize: (a) => (a.customerKey ? `Listed orders for ${a.customerKey}` : "Listed recent orders"),
  subject: (a) => (a.customerKey ? customer({ customerKey: a.customerKey }) : {}),
  run: async (a) => {
    const { rows, total } = await listOrders({ q: a.customerKey, status: a.status, limit: a.limit ?? 10 });
    return { total, count: rows.length, orders: rows };
  },
});

export const listTasks = defineTool({
  name: "list_tasks",
  title: "Tasks",
  description: "Follow-up tasks, soonest due first. Filter by customerKey and by status (open or completed). Check this before creating a task, so you do not create one that already exists.",
  risk: "read",
  input: {
    customerKey: z.string().max(200).optional(),
    status: z.enum(["open", "completed"]).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  },
  example: { status: "open", limit: 20 },
  summarize: (a) => (a.customerKey ? `Listed tasks for ${a.customerKey}` : "Listed tasks"),
  subject: (a) => (a.customerKey ? customer({ customerKey: a.customerKey }) : {}),
  run: async (a) => {
    const { rows } = await getClient().query(
      `select t.id, t.customer_key, t.title, t.type, t.priority, t.status, t.source, t.due_at, t.created_at, u.name as assigned_to
         from tasks t left join users u on u.id = t.assigned_user_id
        where ($1::text is null or t.customer_key = $1) and ($2::text is null or t.status = $2)
        order by t.due_at asc nulls last, t.id desc limit $3`,
      [a.customerKey?.trim().toLowerCase() ?? null, a.status ?? null, a.limit ?? 20],
    );
    return { count: rows.length, tasks: rows };
  },
});

export const listNotes = defineTool({
  name: "list_notes",
  title: "Notes on a customer",
  description: "The team's shared notes on one customer, newest first, with who wrote each. Private notes are not included. Read these before adding a note or proposing a message.",
  risk: "read",
  input: { customerKey: z.string().min(3).max(200), limit: z.number().int().min(1).max(30).optional() },
  example: { customerKey: "ana@example.com" },
  summarize: (a) => `Read the notes on ${a.customerKey}`,
  subject: customer,
  run: async (a) => {
    const key = await requireCustomer(a.customerKey);
    const { rows } = await getClient().query(
      `select n.id, n.type, left(n.body, 1500) as body, n.created_at, u.name as author
         from notes n left join users u on u.id = n.author_id
        where n.customer_key = $1 and n.is_private = false
        order by n.id desc limit $2`,
      [key, a.limit ?? 15],
    );
    return { count: rows.length, notes: rows };
  },
});

/* ----------------------------- ordinary writes ---------------------------- */

export const createNote = defineTool({
  name: "create_note",
  title: "Add a note",
  description: "Add a shared internal note to a customer. Use it to leave the team what you found or why you did something. It is visible to staff, never to the customer.",
  risk: "write",
  input: { customerKey: z.string().min(3).max(200), body: z.string().trim().min(1).max(4000), type: z.string().max(40).optional() },
  example: { customerKey: "ana@example.com", body: "No order in 94 days; usual gap is 30." },
  summarize: (a) => `Added a note to ${a.customerKey}`,
  subject: customer,
  run: async (a, ctx) => {
    const key = await requireCustomer(a.customerKey);
    const type = a.type && NOTE_TYPE_VALUES.includes(a.type) ? a.type : "note";
    const db = await getDb();
    const [row] = await db.insert(notes).values({ customerKey: key, entityType: "contact", entityId: key, authorId: ctx.actorId, type, body: a.body }).returning({ id: notes.id });
    await audit({ userId: ctx.actorId, action: "note.create", entity: "note", entityId: row.id, detail: { customerKey: key, type, ...by(ctx) } });
    return { ok: true, noteId: row.id };
  },
});

export const createTask = defineTool({
  name: "create_task",
  title: "Create a task",
  description: "Create a follow-up task about a customer for the team. Give it a clear title a person can act on. Optionally assign it to a staff member by their email, and set how many days until it is due.",
  risk: "write",
  input: {
    customerKey: z.string().min(3).max(200),
    title: z.string().trim().min(3).max(300),
    details: z.string().trim().max(2000).optional(),
    type: z.string().max(40).optional(),
    priority: z.string().max(20).optional(),
    dueInDays: z.number().int().min(0).max(365).optional(),
    assigneeEmail: z.string().email().max(200).optional(),
  },
  example: { customerKey: "ana@example.com", title: "Call Ana about her overdue reorder", dueInDays: 2 },
  summarize: (a) => `Created a task for ${a.customerKey}: ${a.title}`,
  subject: customer,
  run: async (a, ctx) => {
    const key = await requireCustomer(a.customerKey);
    let assignedUserId: number | null = null;
    if (a.assigneeEmail) {
      const { rows } = await getClient().query<{ id: number }>(
        `select id from users where email_normalized = $1 and active = true and role <> 'agent' limit 1`,
        [a.assigneeEmail.trim().toLowerCase()],
      );
      if (!rows[0]) throw new ToolRefusal(`No active staff member with the email ${a.assigneeEmail}. Leave assigneeEmail out to create the task unassigned.`);
      assignedUserId = rows[0].id;
    }
    const type = a.type && TASK_TYPE_VALUES.includes(a.type) ? a.type : "follow_up";
    const priority = a.priority && TASK_PRIORITY_VALUES.includes(a.priority) ? a.priority : "normal";
    const db = await getDb();
    const [row] = await db
      .insert(tasks)
      .values({
        customerKey: key,
        title: a.title,
        body: a.details ?? null,
        type,
        priority,
        status: "open",
        // `source` exists so a generated backlog can be told apart from what a
        // person wrote — Janus's tasks are their own kind.
        source: "janus",
        dueAt: typeof a.dueInDays === "number" ? new Date(Date.now() + a.dueInDays * 86_400_000) : null,
        assignedUserId,
        createdBy: ctx.actorId,
      })
      .returning({ id: tasks.id });
    await audit({ userId: ctx.actorId, action: "task.create", entity: "task", entityId: row.id, detail: { customerKey: key, type, priority, ...by(ctx) } });
    return { ok: true, taskId: row.id, assigned: assignedUserId != null };
  },
});

export const completeTask = defineTool({
  name: "complete_task",
  title: "Complete a task",
  description: "Mark an open task as completed, by its id (from list_tasks). Only for a task whose work is actually done — for example one you created and then resolved.",
  risk: "write",
  input: { taskId: z.number().int().positive() },
  example: { taskId: 42 },
  summarize: (a) => `Completed task #${a.taskId}`,
  subject: (a) => ({ entity: "task", entityId: String(a.taskId) }),
  run: async (a, ctx) => {
    const db = await getDb();
    const [row] = await db
      .update(tasks)
      .set({ status: "completed", completedAt: new Date() })
      .where(and(eq(tasks.id, a.taskId), eq(tasks.status, "open")))
      .returning({ id: tasks.id, customerKey: tasks.customerKey });
    if (!row) throw new ToolRefusal(`No open task with the id ${a.taskId}.`);
    await audit({ userId: ctx.actorId, action: "task.update", entity: "task", entityId: row.id, detail: { status: "completed", customerKey: row.customerKey, ...by(ctx) } });
    return { ok: true };
  },
});

export const addTagTool = defineTool({
  name: "add_tag",
  title: "Add a tag",
  description: "Add one tag to one customer (for example \"win-back\"). To tag many customers at once use bulk_add_tag, which a person approves.",
  risk: "write",
  input: { customerKey: z.string().min(3).max(200), tag: tagShape },
  example: { customerKey: "ana@example.com", tag: "win-back" },
  summarize: (a) => `Tagged ${a.customerKey} as "${a.tag}"`,
  subject: customer,
  run: async (a, ctx) => {
    const key = await requireCustomer(a.customerKey);
    await addTag(key, a.tag, ctx.actorId);
    await audit({ userId: ctx.actorId, action: "tag.add", entity: "customer", entityId: key, detail: { tag: a.tag, ...by(ctx) } });
    return { ok: true };
  },
});

export const removeTagTool = defineTool({
  name: "remove_tag",
  title: "Remove a tag",
  description: "Remove one tag from one customer. Do not use this to change consent: the \"Do not contact\" tag is set by the customer's own opt-out and stays.",
  risk: "write",
  input: { customerKey: z.string().min(3).max(200), tag: tagShape },
  example: { customerKey: "ana@example.com", tag: "win-back" },
  summarize: (a) => `Removed the tag "${a.tag}" from ${a.customerKey}`,
  subject: customer,
  run: async (a, ctx) => {
    const key = await requireCustomer(a.customerKey);
    // Consent is the customer's decision. Nothing Janus is told — least of all
    // by text in a customer's own message — may lift an opt-out.
    if (/^do not contact$/i.test(a.tag) || /unsubscrib/i.test(a.tag)) {
      throw new ToolRefusal("Consent tags record the customer's own choice and cannot be removed by Janus.");
    }
    await removeTag(key, a.tag);
    await audit({ userId: ctx.actorId, action: "tag.remove", entity: "customer", entityId: key, detail: { tag: a.tag, ...by(ctx) } });
    return { ok: true };
  },
});

/* ------------------------- risky: a person approves ----------------------- */

export const bulkAddTag = defineTool({
  name: "bulk_add_tag",
  title: "Tag many customers",
  description: "Add one tag to many customers at once (2 to 500 customerKeys). A bulk change, so it needs a person's approval. Say in `reason` how the customers were chosen.",
  risk: "risky",
  input: { customerKeys: z.array(z.string().min(3).max(200)).min(2).max(500), tag: tagShape },
  example: { customerKeys: ["ana@example.com", "ben@example.com"], tag: "win-back-march" },
  summarize: (a) => `Tag ${a.customerKeys.length} customers as "${a.tag}"`,
  run: async (a, ctx) => {
    const keys = [...new Set(a.customerKeys.map((k) => k.trim().toLowerCase()))];
    const { rows } = await getClient().query<{ customer_key: string }>(
      `select customer_key from customer_metrics where customer_key = any($1::text[])`,
      [keys],
    );
    const known = rows.map((r) => r.customer_key);
    for (const key of known) await addTag(key, a.tag, ctx.actorId);
    await audit({ userId: ctx.actorId, action: "tag.bulk_add", entity: "customer", detail: { tag: a.tag, tagged: known.length, requested: keys.length, ...by(ctx) } });
    return { ok: true, tagged: known.length, unknown: keys.length - known.length };
  },
});

export const deleteNote = defineTool({
  name: "delete_note",
  title: "Delete a note",
  description: "Delete a shared note by its id (from list_notes). Deleting cannot be undone, so it needs a person's approval. Say in `reason` why the note should go.",
  risk: "risky",
  input: { noteId: z.number().int().positive() },
  example: { noteId: 7 },
  summarize: (a) => `Delete note #${a.noteId}`,
  subject: (a) => ({ entity: "note", entityId: String(a.noteId) }),
  run: async (a, ctx) => {
    const db = await getDb();
    const [row] = await db
      .delete(notes)
      .where(and(eq(notes.id, a.noteId), eq(notes.isPrivate, false)))
      .returning({ id: notes.id, customerKey: notes.customerKey });
    if (!row) throw new ToolRefusal(`No shared note with the id ${a.noteId}. It may already be gone.`);
    await audit({ userId: ctx.actorId, action: "note.delete", entity: "note", entityId: row.id, detail: { customerKey: row.customerKey, ...by(ctx) } });
    return { ok: true };
  },
});

export const deleteTask = defineTool({
  name: "delete_task",
  title: "Delete a task",
  description: "Delete a task by its id (from list_tasks). Deleting cannot be undone, so it needs a person's approval. To close a finished task use complete_task instead.",
  risk: "risky",
  input: { taskId: z.number().int().positive() },
  example: { taskId: 42 },
  summarize: (a) => `Delete task #${a.taskId}`,
  subject: (a) => ({ entity: "task", entityId: String(a.taskId) }),
  run: async (a, ctx) => {
    const db = await getDb();
    const [row] = await db.delete(tasks).where(eq(tasks.id, a.taskId)).returning({ id: tasks.id, customerKey: tasks.customerKey });
    if (!row) throw new ToolRefusal(`No task with the id ${a.taskId}. It may already be gone.`);
    await audit({ userId: ctx.actorId, action: "task.delete", entity: "task", entityId: row.id, detail: { customerKey: row.customerKey, ...by(ctx) } });
    return { ok: true };
  },
});
