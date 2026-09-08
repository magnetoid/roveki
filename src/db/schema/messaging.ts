import {
  pgTable,
  integer,
  text,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { ts, orgScope, projectScope } from "./_core";

/** Client messages (§6/§10): the durable record of every SMS, WhatsApp, email
 * and Telegram message — outbound (sent by staff) and inbound (replies). Backs
 * the communication timeline, the unified inbox and inbound webhook capture. */
export const messages = pgTable(
  "messages",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(), // null for anonymous live-chat (channel='chat') with no matched customer
    channel: text().notNull(), // sms | whatsapp | email | telegram | chat
    direction: text().notNull().default("out"), // out | in
    toAddr: text(),
    fromAddr: text(),
    subject: text(), // email only
    body: text().notNull(), // plain-text body (search / preview / fallback)
    html: text(), // original inbound email HTML, rendered in a sandboxed preview
    status: text().notNull().default("sent"), // sent | failed | received | queued
    externalId: text(), // provider message id (Twilio SID, Resend id, …)
    error: text(),
    // Manual call-log disposition (channel='call' only): reached | no_answer |
    // voicemail | busy | call_back | wrong_number | not_interested. Null otherwise.
    outcome: text(),
    sessionId: integer(), // chat_sessions.id for channel='chat'
    userId: integer(), // staff sender; null for inbound
    // email_accounts.id when this email belongs to a PRIVATE per-user mailbox;
    // null = the shared org mailbox (or a non-email channel), visible to everyone.
    mailboxId: integer(),
    createdAt: ts().defaultNow(),
    // Advanced on every UPDATE by a DB trigger (migration 0082) so incremental
    // backups only re-dump changed messages instead of the whole table each run
    // (see backup/core.ts watermark selection).
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("messages_customer_idx").on(t.customerKey),
    index("messages_created_idx").on(t.createdAt),
    index("messages_updated_idx").on(t.updatedAt),
    index("messages_session_idx").on(t.sessionId),
    index("messages_mailbox_idx").on(t.mailboxId),
    // Inbound idempotency backstop: storeInbound's SELECT-then-INSERT dedup is a
    // TOCTOU race (a Twilio webhook retry / two overlapping IMAP polls can both
    // pass the SELECT) — this partial unique index makes the second insert a
    // no-op conflict instead of a duplicate row (+ doubled consent side effects).
    // coalesce(mailbox_id, -1): NULLs are distinct in Postgres unique indexes,
    // and the shared org mailbox stores mailbox_id NULL.
    uniqueIndex("messages_inbound_external_uq")
      .on(t.externalId, sql`coalesce(${t.mailboxId}, -1)`)
      .where(sql`${t.direction} = 'in' and ${t.externalId} is not null`),
  ],
);

/** Email mailboxes (§email). Two kinds share this table:
 *  - SHARED: ownerUserId = null — the org inbox everyone sees (today the shared
 *    creds still live in the `credentials` blob; this row model is where private
 *    mailboxes live and where a shared row can move later).
 *  - PRIVATE: ownerUserId set — a mailbox a user connects for themselves; its
 *    mail is visible only to that user (+ admins/managers). Passwords are stored
 *    AES-256-GCM-encrypted (see lib/crypto), never plaintext. */
export const emailAccounts = pgTable(
  "email_accounts",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    ownerUserId: integer(), // null = shared; set = private to this user
    label: text().notNull(),
    // "imap" = manual IMAP/SMTP (stored password); "google" = XOAUTH2 via the owner's
    // Google connection (no password). Additive — existing rows default to "imap".
    provider: text().notNull().default("imap"),
    // IMAP (receive)
    imapHost: text().notNull(),
    imapPort: integer().notNull().default(993),
    imapUser: text().notNull(),
    imapPasswordEnc: text().notNull(),
    imapSecure: boolean().notNull().default(true),
    // SMTP (send)
    smtpHost: text().notNull(),
    smtpPort: integer().notNull().default(465),
    smtpUser: text().notNull(),
    smtpPasswordEnc: text().notNull(),
    smtpSecure: boolean().notNull().default(true),
    smtpFrom: text(), // From header; defaults to smtpUser
    active: boolean().notNull().default(true),
    lastPolledAt: ts(),
    lastError: text(),
    // Poller UID watermark: ingest everything ABOVE lastUid regardless of read
    // state (the old unseen-only poll missed any mail the owner read in Gmail
    // before the next tick). uidValidity is the IMAP mailbox generation the
    // watermark belongs to (text — servers may exceed int32); a change resets it.
    lastUid: integer(),
    uidValidity: text(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [index("email_accounts_owner_idx").on(t.ownerUserId)],
);

/** Live-chat / help-desk sessions (§6/§2). A website visitor opens a session via
 * the embeddable widget; messages live in `messages` (channel='chat', session_id).
 * When the visitor gives an email that matches a customer, customerKey is linked
 * and the conversation surfaces in that Customer 360 timeline + the unified inbox. */
export const chatSessions = pgTable(
  "chat_sessions",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    token: text().notNull().unique(), // public token held by the widget (localStorage)
    customerKey: text(), // linked when visitor email matches a customer
    visitorName: text(),
    visitorEmail: text(),
    pageUrl: text(),
    status: text().notNull().default("open"), // open | closed
    assignedUserId: integer(),
    lastMessageAt: ts().defaultNow(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("chat_sessions_status_idx").on(t.status),
    index("chat_sessions_customer_idx").on(t.customerKey),
  ],
);

/** In-app notifications (top-bar bell): one row per user per event. */
export const notifications = pgTable(
  "notifications",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    userId: integer().notNull(),
    type: text().notNull(), // task_assigned | inbound_message | deal_stage | approval_pending | ...
    title: text().notNull(),
    body: text(),
    href: text(),
    /**
     * Who this notification is ABOUT (not who receives it — that's userId).
     *
     * These rows carry real customer PII: "New email from Jane Doe" with 140
     * characters of what she wrote, and her percent-encoded address in `href`.
     * Without this column the table was invisible to GDPR erasure — every sweep
     * in gdprDelete keys on customer_key, and so does the characterization test
     * that walks information_schema looking for tables that hold a subject. So
     * an erased person's name and words stayed in the bell indefinitely while
     * the erasure was audited as complete.
     *
     * Nullable: plenty of notifications are about nobody (a backup finished, an
     * approval is waiting). Populated by notifySafe's `about` field.
     */
    customerKey: text(),
    readAt: ts(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.readAt),
    index("notifications_customer_idx").on(t.customerKey),
  ],
);

/** Inbox triage state for a conversation. Conversations are DERIVED (per
 * customer / chat session / unknown sender), so state hangs off a (kind, refKey)
 * pair rather than a conversation row. "Done" is doneAt-based and reopen is
 * derived: a conversation counts as done only while doneAt >= its latest
 * message — a new inbound automatically reopens it with zero ingestion changes. */
export const conversationStates = pgTable(
  "conversation_states",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    kind: text().notNull(), // customer | chat | unknown
    refKey: text().notNull(), // customer_key | chat session id | "channel:sender"
    doneAt: ts(), // null = open; done while doneAt >= latest message
    assigneeId: integer(), // teammate working this conversation (null = unassigned)
    updatedAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("conversation_states_ref_uq").on(t.kind, t.refKey)],
);

/** Per-user read watermark for a conversation — unread = latest inbound message
 * newer than lastReadAt (or no row). Written when a user opens the thread. */
export const conversationReads = pgTable(
  "conversation_reads",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    userId: integer().notNull(),
    kind: text().notNull(),
    refKey: text().notNull(),
    lastReadAt: ts().notNull().defaultNow(),
  },
  (t) => [uniqueIndex("conversation_reads_ref_uq").on(t.userId, t.kind, t.refKey)],
);

/** Reusable message templates (§11/§20) for the unified-inbox composer and
 * quick actions. One row per template; `channel` scopes it to email / SMS /
 * WhatsApp / Telegram (or "any"). `body` supports {name}/{clinic}/{product}
 * variables; `subject` is email-only. Shared across an org's projects. */
export const messageTemplates = pgTable(
  "message_templates",
  {
    ...orgScope(),
    id: serial().primaryKey(),
    name: text().notNull(),
    channel: text().notNull().default("any"), // any | email | sms | whatsapp | telegram
    category: text(), // reorder | sample | winback | vip | ... (optional grouping)
    subject: text(), // email only
    body: text().notNull(),
    // "plain" = the text lives in `body` verbatim (SMS/WhatsApp/Telegram + simple
    // emails). "html" = `body` holds compiled/sending HTML (designed emails +
    // newsletters) and `designDoc` holds the GrapesJS/MJML project JSON so the
    // drag-drop designer can re-open it. Existing rows default to "plain".
    format: text().notNull().default("plain"), // plain | html
    designDoc: jsonb(), // GrapesJS project JSON (html templates only) — re-editable source
    enabled: boolean().notNull().default(true),
    createdBy: integer(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [index("message_templates_channel_idx").on(t.channel)],
);

export type EmailAccount = typeof emailAccounts.$inferSelect;
export type MessageTemplateRow = typeof messageTemplates.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
