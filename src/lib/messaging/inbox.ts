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
import { latestOpenDraftForCustomer } from "@/lib/crm/order-drafts";

/**
 * The display name for a conversation row, company-first.
 *
 * A clinic emails from one buyer's address but IS the account — "Aurora Skin
 * Clinic" is what a rep recognises in a list, not "Naomi Field". `briefingQueues`
 * already names accounts this way, so the two screens agree on who a row is
 * about. `cm` is customer_metrics, `cc` is customer_contact.
 */
const DISPLAY_NAME_SQL = `COALESCE(
  NULLIF(TRIM(cc.company), ''),
  NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
  cm.email
)`;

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
        COALESCE(${DISPLAY_NAME_SQL}, l.customer_key) AS name
      FROM latest l
      JOIN counts c ON c.customer_key = l.customer_key
      LEFT JOIN customer_metrics cm ON cm.customer_key = l.customer_key
      LEFT JOIN customer_contact cc ON cc.customer_key = l.customer_key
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
        COALESCE(${DISPLAY_NAME_SQL}, cs.visitor_name, cs.visitor_email, 'Anonymous visitor') AS name,
        (SELECT body FROM messages m WHERE m.session_id = cs.id ORDER BY m.id DESC LIMIT 1) AS body,
        (SELECT direction FROM messages m WHERE m.session_id = cs.id ORDER BY m.id DESC LIMIT 1) AS direction,
        (SELECT count(*)::int FROM messages m WHERE m.session_id = cs.id) AS "messageCount"
      FROM chat_sessions cs
      LEFT JOIN customer_metrics cm ON cm.customer_key = cs.customer_key
      LEFT JOIN customer_contact cc ON cc.customer_key = cs.customer_key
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
  /** Calls plugin only: the talk time and AI summary of the call this message
   * mirrors. Both null for a manually logged call — `logManualCall` writes only
   * the `messages` row, so there is no duration recorded anywhere and the chip
   * falls back to the message body. */
  callDurationSec: number | null;
  callSummary: string | null;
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
              m.mailbox_id AS "mailboxId", ma.label AS "mailboxLabel",
              NULL::int AS "callDurationSec", NULL::text AS "callSummary"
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
              NULL::int AS "mailboxId", NULL::text AS "mailboxLabel",
              NULL::int AS "callDurationSec", NULL::text AS "callSummary"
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
              m.mailbox_id AS "mailboxId", ma.label AS "mailboxLabel",
              ca.duration_sec AS "callDurationSec", ca.ai_summary AS "callSummary"
         FROM messages m
         LEFT JOIN users u ON u.id = m.user_id
         LEFT JOIN email_accounts ma ON ma.id = m.mailbox_id
         -- The call a channel='call' message mirrors, for the timeline's call
         -- chip. Left-joined rather than fetched per row: the whole thread is
         -- capped at 500 messages, so this is one hash join, not N queries.
         LEFT JOIN calls ca ON ca.message_id = m.id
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
  /** customer_metrics.total_spent — EX-VAT customer spend, not the gross revenue
   * the Briefing reports. Any label on it has to say so or the two screens read
   * as contradicting each other. */
  totalSpent: number | null;
  paidOrders: number | null;
  lastOrderAt: string | Date | null;
  reorderStatus: string | null;
  /** Average paid order value — the "usual basket" a reply can be sized against. */
  aov: number | null;
  /** Negative = already overdue. Feeds `accountStanding()`, never the AI prompt. */
  daysUntilDue: number | null;
  medianCycleDays: number | null;
  /** high | medium | low — gates whether the cycle is worth stating out loud. */
  reorderConfidence: string | null;
  frequencyBand: string | null;
  openTasks: number;
  /** The subset of openTasks already past due — an open task and a late one are
   * different news, and one count cannot carry both. */
  overdueTasks: number;
  openDeals: number;
  /** The single in-flight quote for this customer, if any. Display is role-gated
   * by the caller (`ROLE_SETS.commerceSalesUp`, the gate /orders/drafts uses). */
  draftOrder: { id: number; status: string } | null;
  tags: string[];
}

/** The details-rail payload for a customer conversation: identity, health,
 * value, open work and tags. Returns null for unknown/anonymous senders.
 *
 * Widening this is strictly additive on purpose — /deals/[id], the deal customer
 * snapshot and the conversation copilot all read the same shape, and a field
 * removed here breaks three screens that never asked for the change. */
export async function getConversationContext(customerKey: string): Promise<ConversationContext | null> {
  const client = getClient();
  const { rows } = await client.query<Omit<ConversationContext, "tags" | "draftOrder">>(
    `SELECT
        cm.customer_key AS "customerKey",
        COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'')||' '||COALESCE(cm.last_name,'')),''), cm.email, cm.customer_key) AS name,
        cm.email, cc.phone, cc.company, cc.city, cc.country,
        cm.lifecycle_stage AS "lifecycleStage",
        cm.health_score AS "healthScore", cm.health_status AS "healthStatus",
        cm.total_spent::float8 AS "totalSpent", cm.paid_orders_count AS "paidOrders",
        cm.last_order_at AS "lastOrderAt", cm.reorder_status AS "reorderStatus",
        cm.aov::float8 AS "aov",
        cm.days_until_due AS "daysUntilDue",
        cm.median_interpurchase_days::float8 AS "medianCycleDays",
        cm.reorder_confidence AS "reorderConfidence",
        cm.frequency_band AS "frequencyBand",
        (SELECT count(*)::int FROM tasks t WHERE t.customer_key = cm.customer_key AND t.status = 'open') AS "openTasks",
        -- Same FILTER split briefingQueues uses, so "1 overdue" means the same
        -- thing in the inbox rail as it does on the home page.
        (SELECT count(*) FILTER (WHERE t.due_at < now())::int
           FROM tasks t WHERE t.customer_key = cm.customer_key AND t.status = 'open') AS "overdueTasks",
        (SELECT count(*)::int FROM deals d WHERE d.customer_key = cm.customer_key AND d.stage NOT IN ('converted','lost')) AS "openDeals"
       FROM customer_metrics cm
       LEFT JOIN customer_contact cc ON cc.customer_key = cm.customer_key
      WHERE cm.customer_key = $1 LIMIT 1`,
    [customerKey],
  );
  const row = rows[0];
  if (!row) return null;
  const [{ rows: tagRows }, draftOrder] = await Promise.all([
    client.query<{ tag: string }>(`SELECT tag FROM customer_tags WHERE customer_key = $1 ORDER BY tag`, [customerKey]),
    latestOpenDraftForCustomer(customerKey),
  ]);
  return { ...row, draftOrder, tags: tagRows.map((t) => t.tag) };
}

export interface InboxMailHealth {
  /** Active email accounts this viewer can see. Zero → no freshness line. */
  accounts: number;
  lastPolledAt: string | Date | null;
  erroring: number;
}

/**
 * Is the mail actually arriving? The conversation list's footer answers it.
 *
 * A stalled IMAP poller is invisible on this screen — the list simply stops
 * growing, which looks identical to a quiet morning, and the first sign of
 * trouble is a customer asking why nobody replied. Scoped with the same rule
 * `visibleMailboxSql` applies to messages: shared mailboxes belong to everyone,
 * private ones only to their owner, so nobody learns that someone else's
 * mailbox is broken.
 */
export async function inboxMailHealth(viewer: MailboxViewer): Promise<InboxMailHealth> {
  const client = getClient();
  const uid = Number.isInteger(viewer.userId) ? viewer.userId : -1;
  const scope = viewer.isAdmin ? "TRUE" : `(owner_user_id IS NULL OR owner_user_id = ${uid})`;
  const { rows } = await client.query<InboxMailHealth>(
    `SELECT count(*)::int AS "accounts",
            max(last_polled_at) AS "lastPolledAt",
            count(*) FILTER (WHERE last_error IS NOT NULL)::int AS "erroring"
       FROM email_accounts
      WHERE active AND ${scope}`,
    [],
  );
  return rows[0] ?? { accounts: 0, lastPolledAt: null, erroring: 0 };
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
