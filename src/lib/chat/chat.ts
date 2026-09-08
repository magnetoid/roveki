/** Live-chat / help-desk data layer (§6/§2). Website visitors open a session via
 * the embeddable widget; messages are stored in `messages` (channel='chat',
 * session_id). Sessions link to a customer when the visitor's email matches. */
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { chatSessions, messages, customerMetrics, users } from "@/db/schema";
import { emailOrNull as normEmail } from "@/lib/normalize";


/** Customers are keyed by their normalized email, so a match links the session. */
async function findCustomerKey(email: string | null): Promise<string | null> {
  if (!email) return null;
  const db = await getDb();
  const [row] = await db
    .select({ k: customerMetrics.customerKey })
    .from(customerMetrics)
    .where(eq(customerMetrics.customerKey, email))
    .limit(1);
  return row?.k ?? null;
}

export interface NewSession {
  name?: string;
  email?: string;
  pageUrl?: string;
}

export async function createSession(input: NewSession): Promise<{ token: string; sessionId: number }> {
  const db = await getDb();
  const email = normEmail(input.email);
  const customerKey = await findCustomerKey(email);
  const token = randomUUID();
  const [s] = await db
    .insert(chatSessions)
    .values({
      token,
      customerKey,
      visitorName: input.name?.trim().slice(0, 120) || null,
      visitorEmail: email,
      pageUrl: input.pageUrl?.slice(0, 500) || null,
    })
    .returning({ id: chatSessions.id });
  return { token, sessionId: s.id };
}

async function sessionByToken(token: string) {
  const db = await getDb();
  const [s] = await db.select().from(chatSessions).where(eq(chatSessions.token, token)).limit(1);
  return s ?? null;
}

/** Inbound message from the website widget. Re-opens a closed session. */
export async function addWidgetMessage(token: string, body: string): Promise<{ ok: boolean; error?: string }> {
  const text = body.trim().slice(0, 4000);
  if (!text) return { ok: false, error: "empty message" };
  const db = await getDb();
  const s = await sessionByToken(token);
  if (!s) return { ok: false, error: "unknown session" };
  await db.insert(messages).values({
    customerKey: s.customerKey,
    channel: "chat",
    direction: "in",
    sessionId: s.id,
    body: text,
    status: "received",
  });
  await db.update(chatSessions).set({ lastMessageAt: new Date(), status: "open" }).where(eq(chatSessions.id, s.id));
  return { ok: true };
}

export interface WidgetMessage {
  id: number;
  direction: string;
  body: string;
  createdAt: string | Date | null;
}

/** Widget polls for messages newer than `afterId` (staff replies + its own echo). */
export async function pollMessages(
  token: string,
  afterId: number,
): Promise<{ messages: WidgetMessage[]; status: string } | null> {
  const db = await getDb();
  const s = await sessionByToken(token);
  if (!s) return null;
  const rows = await db
    .select({ id: messages.id, direction: messages.direction, body: messages.body, createdAt: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.sessionId, s.id), gt(messages.id, afterId)))
    .orderBy(asc(messages.id));
  return { messages: rows, status: s.status };
}

// --- Staff side ---


export async function getSession(sessionId: number): Promise<typeof chatSessions.$inferSelect | null> {
  const db = await getDb();
  const [s] = await db.select().from(chatSessions).where(eq(chatSessions.id, sessionId)).limit(1);
  return s ?? null;
}

export interface ChatMessageView {
  id: number;
  direction: string;
  body: string;
  status: string;
  createdAt: string | Date | null;
  userId: number | null;
  userName: string | null;
}

export async function sessionMessages(sessionId: number): Promise<ChatMessageView[]> {
  const db = await getDb();
  return db
    .select({
      id: messages.id,
      direction: messages.direction,
      body: messages.body,
      status: messages.status,
      createdAt: messages.createdAt,
      userId: messages.userId,
      userName: users.name,
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.userId))
    .where(eq(messages.sessionId, sessionId))
    .orderBy(asc(messages.id));
}

export async function replyToSession(
  sessionId: number,
  userId: number,
  body: string,
  opts: { autoAssign?: boolean } = {},
): Promise<{ ok: boolean }> {
  const text = body.trim().slice(0, 4000);
  if (!text) return { ok: false };
  const db = await getDb();
  const s = await getSession(sessionId);
  if (!s) return { ok: false };
  await db.insert(messages).values({
    customerKey: s.customerKey,
    channel: "chat",
    direction: "out",
    sessionId,
    userId,
    body: text,
    status: "sent",
  });
  // Claim the session for the replying user when they've opted into auto-assign
  // and it isn't already owned — "whoever I reply to becomes mine".
  const claim = opts.autoAssign && s.assignedUserId == null ? { assignedUserId: userId } : {};
  await db
    .update(chatSessions)
    .set({ lastMessageAt: new Date(), status: "open", ...claim })
    .where(eq(chatSessions.id, sessionId));
  return { ok: true };
}

export async function closeSession(sessionId: number): Promise<void> {
  const db = await getDb();
  await db.update(chatSessions).set({ status: "closed" }).where(eq(chatSessions.id, sessionId));
}
