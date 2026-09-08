/**
 * Inbox triage state — Done/Reopen, assignment and per-user read watermarks for
 * the DERIVED conversations of the communications hub (per customer / chat
 * session / unknown sender). State hangs off a (kind, refKey) pair:
 *   customer → customer_key · chat → String(sessionId) · unknown → "channel:sender".
 *
 * "Done" semantics: a conversation is done only while doneAt >= its latest
 * message. Any newer message (inbound or outbound) makes it open again — reopen
 * is derived at read time, so no webhook/ingestion path needs to know about it.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { conversationStates, conversationReads, users } from "@/db/schema";
import type { Conversation } from "@/lib/messaging/inbox";
import { conversationRef, type ConversationKind } from "@/lib/messaging/inbox-ref";

export { conversationRef, type ConversationKind };

/** A hub conversation annotated with its triage state. */
export type TriagedConversation = Conversation & ConversationTriage;

export interface ConversationTriage {
  refKey: string;
  /** Derived: "done" only while doneAt >= the latest message. */
  convStatus: "open" | "done";
  unread: boolean;
  /** Latest message is inbound — the ball is in our court. */
  needsReply: boolean;
  assigneeId: number | null;
  assigneeName: string | null;
}

/** Annotate an assembled conversation list with triage state + the viewer's
 * read watermarks (two bounded queries, matched in JS on (kind, refKey)). */
export async function annotateConversations<T extends Conversation>(
  items: T[],
  viewerUserId: number,
): Promise<(T & ConversationTriage)[]> {
  const db = await getDb();
  const refKeys = [...new Set(items.map((i) => conversationRef(i).refKey).filter(Boolean))];

  const [states, reads] = refKeys.length
    ? await Promise.all([
        db
          .select({
            kind: conversationStates.kind,
            refKey: conversationStates.refKey,
            doneAt: conversationStates.doneAt,
            assigneeId: conversationStates.assigneeId,
            assigneeName: users.name,
          })
          .from(conversationStates)
          .leftJoin(users, eq(users.id, conversationStates.assigneeId))
          .where(inArray(conversationStates.refKey, refKeys)),
        db
          .select({
            kind: conversationReads.kind,
            refKey: conversationReads.refKey,
            lastReadAt: conversationReads.lastReadAt,
          })
          .from(conversationReads)
          .where(and(eq(conversationReads.userId, viewerUserId), inArray(conversationReads.refKey, refKeys))),
      ])
    : [[], []];

  const stateMap = new Map(states.map((s) => [`${s.kind}:${s.refKey}`, s]));
  const readMap = new Map(reads.map((r) => [`${r.kind}:${r.refKey}`, r.lastReadAt]));

  return items.map((item) => {
    const { kind, refKey } = conversationRef(item);
    const key = `${kind}:${refKey}`;
    const s = stateMap.get(key);
    const lastReadAt = readMap.get(key);
    const latestMs = new Date(item.createdAt).getTime();
    const inboundLatest = item.direction === "in";
    return {
      ...item,
      refKey,
      convStatus: (s?.doneAt && new Date(s.doneAt).getTime() >= latestMs ? "done" : "open") as "open" | "done",
      unread: inboundLatest && (!lastReadAt || new Date(lastReadAt).getTime() < latestMs),
      needsReply: inboundLatest,
      assigneeId: s?.assigneeId ?? null,
      assigneeName: s?.assigneeName ?? null,
    };
  });
}

/** Mark done (doneAt = now) or reopen (doneAt = null). Upserts the state row. */
export async function setConversationDone(kind: ConversationKind, refKey: string, done: boolean): Promise<void> {
  const db = await getDb();
  await db
    .insert(conversationStates)
    .values({ kind, refKey, doneAt: done ? new Date() : null, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [conversationStates.kind, conversationStates.refKey],
      set: { doneAt: done ? new Date() : null, updatedAt: new Date() },
    });
}

/** Assign (or unassign with null). Upserts the state row; caller notifies. */
export async function setConversationAssignee(
  kind: ConversationKind,
  refKey: string,
  assigneeId: number | null,
): Promise<void> {
  const db = await getDb();
  await db
    .insert(conversationStates)
    .values({ kind, refKey, assigneeId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [conversationStates.kind, conversationStates.refKey],
      set: { assigneeId, updatedAt: new Date() },
    });
}

/** Move the viewer's read watermark to now for one conversation. */
export async function markConversationRead(userId: number, kind: ConversationKind, refKey: string): Promise<void> {
  const db = await getDb();
  await db
    .insert(conversationReads)
    .values({ userId, kind, refKey, lastReadAt: new Date() })
    .onConflictDoUpdate({
      target: [conversationReads.userId, conversationReads.kind, conversationReads.refKey],
      set: { lastReadAt: sql`now()` },
    });
}
