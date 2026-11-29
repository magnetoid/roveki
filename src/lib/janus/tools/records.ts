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
import { notifySafe } from "@/lib/messaging/notify";
import { requireCustomer } from "./customers";
import { customerKey, janusTag, proposableTag } from "./shapes";
import { defineTool, ToolRefusal, type ToolContext } from "./types";

/** Every change Janus makes is audited under Janus, marked as its own, and — when
 * a person approved it — says who. */
const by = (ctx: ToolContext) => ({ via: "janus", ...(ctx.approvedBy ? { approvedBy: ctx.approvedBy } : {}) });
const customer = (a: { customerKey: string }) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey });

/** The end of the day `days` from now — a task due "today" should not already
 * be overdue the moment it is created. */
function endOfDay(days: number): Date {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setHours(23, 59, 0, 0);
  return d;
}

/* --------------------------------- reads --------------------------------- */

export const listOrdersTool = defineTool({
  name: "list_orders",
  title: "Orders",
  description: "Recent store orders, newest first, optionally for one customer (by customerKey) or one status. Read-only: Roveki never changes the store.",
  risk: "read",
  input: {
    customerKey: customerKey.optional(),
    status: z.string().max(40).optional(),
    limit: z.number().int().min(1).max(25).optional(),
  },
  example: { customerKey: "ana@example.com", limit: 5 },
  summarize: (a) => (a.customerKey ? `Listed orders for ${a.customerKey}` : "Listed recent orders"),
  subject: (a) => (a.customerKey ? customer({ customerKey: a.customerKey }) : {}),
  run: async (a) => {
    if (a.customerKey) {
      // EXACT, on purpose. listOrders() takes a search term and matches it as a
      // substring, so "ana@example.com" also returned diana@example.com's orders
      // — and Janus would then write notes and propose messages from another
      // customer's order history.
      const { rows } = await getClient().query(
        `select o.id, o.number, o.status, o.total, o.date_created
           from woo_orders o
          where o.email_normalized = $1 and ($2::text is null or o.status = $2)
          order by o.date_created desc nulls last limit $3`,
        [a.customerKey, a.status ?? null, a.limit ?? 10],
      );
      return { count: rows.length, orders: rows };
    }
    const { rows, total } = await listOrders({ status: a.status, limit: a.limit ?? 10 });
    return { total, count: rows.length, orders: rows };
  },
});

export const listTasks = defineTool({
  name: "list_tasks",
  title: "Tasks",
  description: "Follow-up tasks, soonest due first. Filter by customerKey and by status (open or completed). Check this before creating a task, so you do not create one that already exists.",
  risk: "read",
  input: {
    customerKey: customerKey.optional(),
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
      [a.customerKey ?? null, a.status ?? null, a.limit ?? 20],
    );
    return { count: rows.length, tasks: rows };
  },
});

export const listNotes = defineTool({
  name: "list_notes",
  title: "Notes on a customer",
  description: "The team's shared notes on one customer, newest first, with who wrote each. Private notes are not included. Read these before adding a note or proposing a message.",
  risk: "read",
  input: { customerKey, limit: z.number().int().min(1).max(30).optional() },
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
  input: { customerKey, body: z.string().trim().min(1).max(4000), type: z.string().max(40).optional() },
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
  description: "Create a follow-up task about a customer for the team. Give it a clear title a person can act on. It goes to the customer's owner and is due today unless you say otherwise: optionally name a staff member by email, and how many days until it is due.",
  risk: "write",
  input: {
    customerKey,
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
    // A task nobody is assigned to and with no date appears on nobody's My Day,
    // badge, digest or calendar — and the generated worklist treats any open
    // task as "a person is handling this" and retires its own. So an unassigned,
    // undated task from Janus would silently REPLACE the rep's task with one
    // they never see. It goes to the customer's active owner, dated.
    let assignedUserId: number | null = null;
    if (!a.assigneeEmail) {
      const { rows } = await getClient().query<{ id: number }>(
        `select u.id from customer_ownership co
           join users u on u.id = co.assigned_user_id and u.active = true and u.role <> 'agent'
          where co.customer_key = $1 limit 1`,
        [key],
      );
      assignedUserId = rows[0]?.id ?? null;
      // No active owner. "Unassigned" is not a safe default here: the task would
      // be on nobody's My Day, and the generated worklist would still retire its
      // own task for this customer because another open one exists. So it falls
      // to a manager or admin, as generated tasks fall to a system user —
      // though only an ACTIVE one, which that code does not check.
      if (assignedUserId == null) {
        const fallback = await getClient().query<{ id: number }>(
          `select id from users where active = true and role in ('admin', 'manager')
            order by case role when 'manager' then 0 else 1 end, id limit 1`,
          [],
        );
        assignedUserId = fallback.rows[0]?.id ?? null;
      }
      if (assignedUserId == null) {
        throw new ToolRefusal("There is nobody to give this task to: the customer has no active owner and there is no active manager or admin. Name a staff member with assigneeEmail, or leave a note instead.");
      }
    }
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
        dueAt: endOfDay(a.dueInDays ?? 0),
        assignedUserId,
        createdBy: ctx.actorId,
      })
      .returning({ id: tasks.id });
    await audit({ userId: ctx.actorId, action: "task.create", entity: "task", entityId: row.id, detail: { customerKey: key, type, priority, ...by(ctx) } });
    if (assignedUserId != null) {
      await notifySafe([assignedUserId], {
        type: "task_assigned",
        title: `Janus left you a task: ${a.title}`,
        body: `A ${priority} priority task about ${key}.`,
        href: `/contacts/${encodeURIComponent(key)}`,
        about: key,
      });
    }
    return { ok: true, taskId: row.id, assigned: assignedUserId != null };
  },
});

export const completeTask = defineTool({
  name: "complete_task",
  title: "Complete a task",
  description: "Mark one of YOUR OWN open tasks as completed, by its id (from list_tasks). You can only complete tasks you created; a task a person created is theirs to close.",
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
      // created_by = Janus: closing the team's follow-ups is not an ordinary
      // write. A person's task is theirs to close.
      .where(and(eq(tasks.id, a.taskId), eq(tasks.status, "open"), eq(tasks.createdBy, ctx.actorId)))
      .returning({ id: tasks.id, customerKey: tasks.customerKey });
    if (!row) throw new ToolRefusal(`There is no open task ${a.taskId} that you created. You can only complete your own tasks; leave the team a note if one of theirs looks done.`);
    await audit({ userId: ctx.actorId, action: "task.update", entity: "task", entityId: row.id, detail: { status: "completed", customerKey: row.customerKey, ...by(ctx) } });
    return { ok: true };
  },
});

export const addTagTool = defineTool({
  name: "add_tag",
  title: "Add a tag",
  description: "Add one of YOUR OWN tags to a customer: a tag starting with \"janus:\" (for example \"janus:reviewed\"), for marking what you have looked at. Any other tag changes what the business does with a customer, so it is proposed with bulk_add_tag and a person approves it.",
  risk: "write",
  input: { customerKey, tag: janusTag },
  example: { customerKey: "ana@example.com", tag: "janus:reviewed" },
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
  description: "Remove one of YOUR OWN tags (starting with \"janus:\") from a customer. Tags a person or the system set are not yours to remove.",
  risk: "write",
  input: { customerKey, tag: janusTag },
  example: { customerKey: "ana@example.com", tag: "janus:reviewed" },
  summarize: (a) => `Removed the tag "${a.tag}" from ${a.customerKey}`,
  subject: customer,
  run: async (a, ctx) => {
    const key = await requireCustomer(a.customerKey);
    await removeTag(key, a.tag);
    await audit({ userId: ctx.actorId, action: "tag.remove", entity: "customer", entityId: key, detail: { tag: a.tag, ...by(ctx) } });
    return { ok: true };
  },
});

/* ------------------------- risky: a person approves ----------------------- */

export const bulkAddTag = defineTool({
  name: "bulk_add_tag",
  title: "Tag customers",
  description: "Add a tag to one or many customers (1 to 500 customerKeys). Tags can change what the business does with a customer — who is contacted, which automation they enter — so this needs a person's approval. Say in `reason` how the customers were chosen and why this tag.",
  risk: "risky",
  input: { customerKeys: z.array(customerKey).min(1).max(500), tag: proposableTag },
  example: { customerKeys: ["ana@example.com", "ben@example.com"], tag: "win-back-march" },
  summarize: (a) => `Tag ${a.customerKeys.length === 1 ? a.customerKeys[0] : `${a.customerKeys.length} customers`} as "${a.tag}"`,
  run: async (a, ctx) => {
    const keys = [...new Set(a.customerKeys)];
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
