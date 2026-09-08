/** Unified channel inbox (§6): every conversation across SMS, WhatsApp, email,
 * Telegram AND website live-chat in one list, newest first.
 *
 * Three conversation kinds are merged:
 *  - "customer": one row per customer for the messaging channels (grouped across
 *    a customer's messages), reply inline.
 *  - "chat": one row per website chat session (which may be an anonymous visitor
 *    with no customer key), opens the threaded session view.
 *  - "unknown": messages on the messaging channels that could not be matched to
 *    a customer (customer_key IS NULL), grouped by sender identifier so inbound
 *    mail/SMS/Telegram from unknown senders is never silently dropped.
 */
import { getClient } from "@/db";
import { visibleMailboxSql, type MailboxViewer } from "@/lib/email/accounts";

/** The stable sender identifier for a message that isn't linked to a customer.
 * For Telegram, from_addr is a display name and the chat id lives in to_addr;
 * for every other channel the sender is from_addr. */
const SENDER_EXPR = `CASE WHEN channel = 'telegram' THEN COALESCE(to_addr, from_addr) ELSE COALESCE(from_addr, to_addr) END`;

export interface Conversation {
  kind: "customer" | "chat" | "unknown";
  /** Stable React key: the customer key, `chat:<sessionId>`, or `unknown:<channel>:<sender>`. */
  key: string;
  /** Link target: the Customer 360, the chat session thread, or the unknown-sender thread. */
  href: string;
  customerKey: string | null;
  sessionId: number | null;
  /** For kind "unknown": the sender identifier the messages are grouped by. */
  sender?: string | null;
  name: string;
  channel: string; // sms | whatsapp | email | telegram | chat
  direction: string;
  body: string;
  status: string;
  createdAt: string | Date;
  messageCount: number;
  /** True when the conversation contains any private-mailbox email (owner-scoped) —
   * drives the "Private" tag on the list row. */
  private?: boolean;
}

interface CustomerRow {
  customerKey: string;
  channel: string;
  direction: string;
  body: string;
  status: string;
  createdAt: string | Date;
  messageCount: number;
  name: string;
  private: boolean;
}

interface ChatRow {
  sessionId: number;
  customerKey: string | null;
  status: string;
  createdAt: string | Date | null;
  name: string;
  body: string | null;
  direction: string | null;
  messageCount: number;
}

interface UnknownRow {
  channel: string;
  sender: string;
  fromAddr: string | null;
  direction: string;
  body: string;
  status: string;
  createdAt: string | Date;
  messageCount: number;
  private: boolean;
}

function ms(d: string | Date | null): number {
  return d ? new Date(d).getTime() : 0;
}

export async function listConversations(
  viewer: MailboxViewer,
  opts: { channel?: string; limit?: number } = {},
): Promise<Conversation[]> {
  const client = getClient();
  // Private-mailbox mail is only visible to its owner (+ admins); shared mail to all.
  const vis = visibleMailboxSql(viewer, "messages.mailbox_id");
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200);
  const ch = opts.channel;
  const wantChat = !ch || ch === "chat";
  const wantCustomer = !ch || ch !== "chat";

  const items: Conversation[] = [];

  if (wantCustomer) {
    // One row per customer over the messaging channels (chat excluded — it is
    // session-based). Optionally narrowed to a single channel by the filter.
    const channelFilter = ch && ch !== "chat" ? ch : null;
    const { rows } = await client.query<CustomerRow>(
      `
      WITH latest AS (
        SELECT DISTINCT ON (customer_key)
          customer_key, channel, direction, body, status, created_at
        FROM messages
        WHERE channel <> 'chat' AND customer_key IS NOT NULL
          AND ($1::text IS NULL OR channel = $1)
          AND ${vis}
        ORDER BY customer_key, created_at DESC
      ),
      counts AS (
        SELECT customer_key, count(*)::int AS n,
               bool_or(mailbox_id IS NOT NULL) AS has_private
        FROM messages
        WHERE channel <> 'chat' AND customer_key IS NOT NULL
          AND ($1::text IS NULL OR channel = $1)
          AND ${vis}
        GROUP BY customer_key
      )
      SELECT
        l.customer_key AS "customerKey",
        l.channel, l.direction, l.body, l.status,
        l.created_at AS "createdAt",
        c.n AS "messageCount",
        c.has_private AS "private",
        COALESCE(
          NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
          cm.email, l.customer_key
        ) AS name
      FROM latest l
      JOIN counts c ON c.customer_key = l.customer_key
      LEFT JOIN customer_metrics cm ON cm.customer_key = l.customer_key
      ORDER BY l.created_at DESC
      LIMIT ${limit}
      `,
      [channelFilter],
    );
    for (const r of rows) {
      items.push({
        kind: "customer",
        key: r.customerKey,
        href: `/contacts/${encodeURIComponent(r.customerKey)}`,
        customerKey: r.customerKey,
        sessionId: null,
        name: r.name,
        channel: r.channel,
        direction: r.direction,
        body: r.body,
        status: r.status,
        createdAt: r.createdAt,
        messageCount: r.messageCount,
        private: r.private,
      });
    }

    // Unmatched messages (customer_key IS NULL) on the messaging channels,
    // grouped per (channel, sender identifier) so nothing is silently dropped.
    const { rows: unknownRows } = await client.query<UnknownRow>(
      `
      WITH unmatched AS (
        SELECT channel, COALESCE(${SENDER_EXPR}, '') AS sender,
               from_addr, direction, body, status, created_at, mailbox_id
        FROM messages
        WHERE channel <> 'chat' AND customer_key IS NULL
          AND ($1::text IS NULL OR channel = $1)
          AND ${vis}
      ),
      latest AS (
        SELECT DISTINCT ON (channel, sender)
          channel, sender, from_addr, direction, body, status, created_at
        FROM unmatched
        ORDER BY channel, sender, created_at DESC
      ),
      counts AS (
        SELECT channel, sender, count(*)::int AS n,
               bool_or(mailbox_id IS NOT NULL) AS has_private
        FROM unmatched
        GROUP BY channel, sender
      )
      SELECT
        l.channel, l.sender,
        l.from_addr AS "fromAddr",
        l.direction, l.body, l.status,
        l.created_at AS "createdAt",
        c.n AS "messageCount",
        c.has_private AS "private"
      FROM latest l
      JOIN counts c ON c.channel = l.channel AND c.sender = l.sender
      ORDER BY l.created_at DESC
      LIMIT ${limit}
      `,
      [channelFilter],
    );
    for (const r of unknownRows) {
      items.push({
        kind: "unknown",
        key: `unknown:${r.channel}:${r.sender}`,
        href: `/inbox?sender=${encodeURIComponent(r.sender)}&channel=${encodeURIComponent(r.channel)}`,
        customerKey: null,
        sessionId: null,
        sender: r.sender,
        // For Telegram the sender identifier is the chat id; from_addr carries
        // the human display name — prefer it when present.
        name: (r.fromAddr ?? "").trim() || r.sender || "Unknown sender",
        channel: r.channel,
        direction: r.direction,
        body: r.body,
        status: r.status,
        createdAt: r.createdAt,
        messageCount: r.messageCount,
        private: r.private,
      });
    }
  }

  if (wantChat) {
    const { rows } = await client.query<ChatRow>(
      `
      SELECT
        cs.id AS "sessionId",
        cs.customer_key AS "customerKey",
        cs.status,
        cs.last_message_at AS "createdAt",
        COALESCE(
          NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
          cm.email, cs.visitor_name, cs.visitor_email, 'Anonymous visitor'
        ) AS name,
        (SELECT body FROM messages m WHERE m.session_id = cs.id ORDER BY m.id DESC LIMIT 1) AS body,
        (SELECT direction FROM messages m WHERE m.session_id = cs.id ORDER BY m.id DESC LIMIT 1) AS direction,
        (SELECT count(*)::int FROM messages m WHERE m.session_id = cs.id) AS "messageCount"
      FROM chat_sessions cs
      LEFT JOIN customer_metrics cm ON cm.customer_key = cs.customer_key
      ORDER BY cs.last_message_at DESC NULLS LAST
      LIMIT ${limit}
      `,
      [],
    );
    for (const r of rows) {
      items.push({
        kind: "chat",
        key: `chat:${r.sessionId}`,
        href: `/chat/${r.sessionId}`,
        customerKey: r.customerKey,
        sessionId: r.sessionId,
        name: r.name,
        channel: "chat",
        direction: r.direction ?? "in",
        body: r.body ?? "",
        status: r.status,
        createdAt: r.createdAt ?? new Date(0),
        messageCount: r.messageCount,
      });
    }
  }

  items.sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  return items.slice(0, limit);
}

export interface UnknownMessage {
  id: number;
  channel: string;
  direction: string;
  fromAddr: string | null;
  toAddr: string | null;
  subject: string | null;
  body: string;
  status: string;
  createdAt: string | Date;
}

/** Chronological thread of unmatched messages (customer_key IS NULL) for one
 * sender identifier on one channel — the read-only view behind an "unknown"
 * conversation. `sender` is the identifier produced by SENDER_EXPR (from_addr,
 * or the chat id in to_addr for Telegram). */
export async function listUnknownMessages(
  viewer: MailboxViewer,
  channel: string,
  sender: string,
): Promise<UnknownMessage[]> {
  const client = getClient();
  const vis = visibleMailboxSql(viewer, "messages.mailbox_id");
  const { rows } = await client.query<UnknownMessage>(
    `
    SELECT
      id, channel, direction,
      from_addr AS "fromAddr",
      to_addr AS "toAddr",
      subject, body, status,
      created_at AS "createdAt"
    FROM messages
    WHERE channel <> 'chat' AND customer_key IS NULL
      AND channel = $1 AND COALESCE(${SENDER_EXPR}, '') = $2
      AND ${vis}
    ORDER BY created_at ASC, id ASC
    LIMIT 500
    `,
    [channel, sender],
  );
  return rows;
}

export interface ThreadMessage {
  id: number;
  channel: string;
  direction: string;
  fromAddr: string | null;
  toAddr: string | null;
  subject: string | null;
  body: string;
  html: string | null; // inbound email HTML (sandboxed preview); null → render body
  status: string;
  createdAt: string | Date;
  userName: string | null;
  /** Email only: the private mailbox this message went through (owner-scoped by
   * visibleMailboxSql), or null for the shared org inbox / non-email channels.
   * A non-null id means "private" — surfaced as a badge in the thread. */
  mailboxId: number | null;
  mailboxLabel: string | null;
}

/** The full, oldest-first message timeline behind one conversation — unified
 * across every channel for a customer, or scoped to an unknown sender / chat
 * session. Honours private-mailbox visibility. */
export async function getConversationThread(
  viewer: MailboxViewer,
  sel: { kind: "customer" | "unknown" | "chat"; customerKey?: string | null; channel?: string; sender?: string; sessionId?: number | null },
): Promise<ThreadMessage[]> {
  const client = getClient();
  // Thread queries alias the table as `messages m`, so the visibility predicate
  // must reference the alias — `messages.mailbox_id` is an invalid FROM-clause
  // reference under the alias and throws (500 → empty thread) for any non-admin
  // viewer. (The list/counts queries below use an unaliased `FROM messages`.)
  const vis = visibleMailboxSql(viewer, "m.mailbox_id");

  if (sel.kind === "unknown" && sel.channel && sel.sender != null) {
    const { rows } = await client.query<ThreadMessage>(
      `SELECT m.id, m.channel, m.direction, m.from_addr AS "fromAddr", m.to_addr AS "toAddr",
              m.subject, m.body, m.html, m.status, m.created_at AS "createdAt", NULL::text AS "userName",
              m.mailbox_id AS "mailboxId", ma.label AS "mailboxLabel"
         FROM messages m
         LEFT JOIN email_accounts ma ON ma.id = m.mailbox_id
        WHERE m.channel <> 'chat' AND m.customer_key IS NULL
          AND m.channel = $1 AND COALESCE(${SENDER_EXPR}, '') = $2 AND ${vis}
        ORDER BY m.created_at ASC, m.id ASC LIMIT 500`,
      [sel.channel, sel.sender],
    );
    return rows;
  }

  if (sel.kind === "chat" && sel.sessionId != null) {
    const { rows } = await client.query<ThreadMessage>(
      `SELECT m.id, m.channel, m.direction, m.from_addr AS "fromAddr", m.to_addr AS "toAddr",
              m.subject, m.body, m.html, m.status, m.created_at AS "createdAt", u.name AS "userName",
              NULL::int AS "mailboxId", NULL::text AS "mailboxLabel"
         FROM messages m LEFT JOIN users u ON u.id = m.user_id
        WHERE m.session_id = $1
        ORDER BY m.created_at ASC, m.id ASC LIMIT 500`,
      [sel.sessionId],
    );
    return rows;
  }

  if (sel.kind === "customer" && sel.customerKey) {
    const { rows } = await client.query<ThreadMessage>(
      `SELECT m.id, m.channel, m.direction, m.from_addr AS "fromAddr", m.to_addr AS "toAddr",
              m.subject, m.body, m.html, m.status, m.created_at AS "createdAt", u.name AS "userName",
              m.mailbox_id AS "mailboxId", ma.label AS "mailboxLabel"
         FROM messages m
         LEFT JOIN users u ON u.id = m.user_id
         LEFT JOIN email_accounts ma ON ma.id = m.mailbox_id
        WHERE m.customer_key = $1 AND m.channel <> 'chat' AND ${vis}
        ORDER BY m.created_at ASC, m.id ASC LIMIT 500`,
      [sel.customerKey],
    );
    return rows;
  }
  return [];
}

export interface ConversationContext {
  customerKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  city: string | null;
  country: string | null;
  lifecycleStage: string | null;
  healthScore: number | null;
  healthStatus: string | null;
  totalSpent: number | null;
  paidOrders: number | null;
  lastOrderAt: string | Date | null;
  reorderStatus: string | null;
  openTasks: number;
  openDeals: number;
  tags: string[];
}

/** The details-rail payload for a customer conversation: identity, health,
 * value, open work and tags. Returns null for unknown/anonymous senders. */
export async function getConversationContext(customerKey: string): Promise<ConversationContext | null> {
  const client = getClient();
  const { rows } = await client.query<Omit<ConversationContext, "tags">>(
    `SELECT
        cm.customer_key AS "customerKey",
        COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'')||' '||COALESCE(cm.last_name,'')),''), cm.email, cm.customer_key) AS name,
        cm.email, cc.phone, cc.company, cc.city, cc.country,
        cm.lifecycle_stage AS "lifecycleStage",
        cm.health_score AS "healthScore", cm.health_status AS "healthStatus",
        cm.total_spent::float8 AS "totalSpent", cm.paid_orders_count AS "paidOrders",
        cm.last_order_at AS "lastOrderAt", cm.reorder_status AS "reorderStatus",
        (SELECT count(*)::int FROM tasks t WHERE t.customer_key = cm.customer_key AND t.status = 'open') AS "openTasks",
        (SELECT count(*)::int FROM deals d WHERE d.customer_key = cm.customer_key AND d.stage NOT IN ('converted','lost')) AS "openDeals"
       FROM customer_metrics cm
       LEFT JOIN customer_contact cc ON cc.customer_key = cm.customer_key
      WHERE cm.customer_key = $1 LIMIT 1`,
    [customerKey],
  );
  const row = rows[0];
  if (!row) return null;
  const { rows: tagRows } = await client.query<{ tag: string }>(
    `SELECT tag FROM customer_tags WHERE customer_key = $1 ORDER BY tag`,
    [customerKey],
  );
  return { ...row, tags: tagRows.map((t) => t.tag) };
}

/** Per-channel counts for the inbox filter chips. Messaging channels count
 * messages; "chat" counts sessions (its natural unit of conversation). */
export async function inboxChannelCounts(viewer: MailboxViewer): Promise<{ channel: string; n: number }[]> {
  const client = getClient();
  const vis = visibleMailboxSql(viewer, "messages.mailbox_id");
  const [msg, chat] = await Promise.all([
    client.query<{ channel: string; n: number }>(
      // Match the conversation list: customer conversations AND unknown-sender
      // messages both appear there, so every non-chat message counts.
      `SELECT channel, count(*)::int AS n FROM messages WHERE channel <> 'chat' AND ${vis} GROUP BY channel`,
      [],
    ),
    client.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_sessions`, []),
  ]);
  const counts = msg.rows.slice();
  const chatN = chat.rows[0]?.n ?? 0;
  if (chatN > 0) counts.push({ channel: "chat", n: chatN });
  counts.sort((a, b) => b.n - a.n);
  return counts;
}
