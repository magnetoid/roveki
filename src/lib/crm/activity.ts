/** Read models for a customer's notes, tasks and messages (with user names). */
import { and, or, eq, desc, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { notes, tasks, users, messages } from "@/db/schema";
import { visibleMailboxSql, type MailboxViewer } from "@/lib/email/accounts";

export interface MessageView {
  id: number;
  channel: string;
  direction: string;
  toAddr: string | null;
  subject: string | null;
  body: string;
  status: string;
  outcome: string | null; // manual call-log disposition (channel='call')
  createdAt: Date | null;
  userId: number | null;
  userName: string | null;
}

export async function listMessages(customerKey: string, viewer?: MailboxViewer): Promise<MessageView[]> {
  const db = await getDb();
  // Private-mailbox email is only visible to its owner (+ admins); shared to all.
  // Default (no viewer) = shared-only — the restrictive, non-leaking fallback for
  // background/analytics callers that don't carry a viewer.
  const v: MailboxViewer = viewer ?? { userId: -1, isAdmin: false };
  return db
    .select({
      id: messages.id,
      channel: messages.channel,
      direction: messages.direction,
      toAddr: messages.toAddr,
      subject: messages.subject,
      body: messages.body,
      status: messages.status,
      outcome: messages.outcome,
      createdAt: messages.createdAt,
      userId: messages.userId,
      userName: users.name,
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.userId))
    .where(and(eq(messages.customerKey, customerKey), sql.raw(visibleMailboxSql(v, '"messages"."mailbox_id"'))))
    .orderBy(desc(messages.createdAt));
}

export interface NoteView {
  id: number;
  type: string;
  body: string;
  pinned: boolean;
  isPrivate: boolean;
  followUpAt: Date | null;
  createdAt: Date | null;
  authorId: number;
  authorName: string | null;
}

export interface TaskView {
  id: number;
  title: string;
  type: string;
  priority: string;
  status: string;
  dueAt: Date | null;
  body: string | null;
  completedAt: Date | null;
  createdAt: Date | null;
  assignedUserId: number | null;
  assigneeName: string | null;
  watchers: number[] | null;
}

export async function listNotes(
  customerKey: string,
  viewer?: { userId: number; isAdmin: boolean },
): Promise<NoteView[]> {
  const db = await getDb();
  const conds = [eq(notes.customerKey, customerKey)];
  // Personal (isPrivate) notes are visible only to their author; admins see all
  // (mirrors the calendar). No viewer → shared only (safe default for background).
  if (viewer && !viewer.isAdmin) {
    conds.push(or(eq(notes.isPrivate, false), eq(notes.authorId, viewer.userId))!);
  } else if (!viewer) {
    conds.push(eq(notes.isPrivate, false));
  }
  return db
    .select({
      id: notes.id,
      type: notes.type,
      body: notes.body,
      pinned: notes.pinned,
      isPrivate: notes.isPrivate,
      followUpAt: notes.followUpAt,
      createdAt: notes.createdAt,
      authorId: notes.authorId,
      authorName: users.name,
    })
    .from(notes)
    .leftJoin(users, eq(users.id, notes.authorId))
    .where(and(...conds))
    .orderBy(desc(notes.pinned), desc(notes.createdAt));
}

export async function listTasks(customerKey: string): Promise<TaskView[]> {
  const db = await getDb();
  return db
    .select({
      id: tasks.id,
      title: tasks.title,
      type: tasks.type,
      priority: tasks.priority,
      status: tasks.status,
      dueAt: tasks.dueAt,
      body: tasks.body,
      completedAt: tasks.completedAt,
      createdAt: tasks.createdAt,
      assignedUserId: tasks.assignedUserId,
      assigneeName: users.name,
      watchers: tasks.watchers,
    })
    .from(tasks)
    .leftJoin(users, eq(users.id, tasks.assignedUserId))
    .where(eq(tasks.customerKey, customerKey))
    // open first, then by due date (nulls last), newest created last-resort
    .orderBy(
      sql`case when ${tasks.status} = 'open' then 0 else 1 end`,
      sql`${tasks.dueAt} asc nulls last`,
      desc(tasks.createdAt),
    );
}
