/**
 * GDPR export / delete for a customer (§23). Export bundles everything the CRM
 * holds about a person; delete removes every CRM-owned row keyed to them.
 *
 * The WooCommerce order mirror (woo_orders/woo_order_items) is the store's
 * transactional record and is re-synced from Woo, so erasure of ORDER PII must
 * be done in WooCommerce itself — deleting it here would just be re-pulled. The
 * Woo-derived analytics rollups (customer_metrics, customer_product_stats) are
 * likewise rebuilt by recompute; we still clear them so the contact disappears
 * from the CRM until (if ever) the store re-syncs the underlying orders.
 *
 * Note: invoices / payment_links are financial records that may be subject to
 * accounting-retention obligations; this hard-deletes them because the tool is
 * an explicit admin-invoked erasure for a data-subject request — the admin is
 * asserting erasure is required. Adjust if your retention policy differs.
 *
 * `customerKey` is the person's normalized email (the CRM's contact key), so
 * tables that also carry a bare `email` (rows that were never matched to a
 * contact) are cleared by email too.
 */
import { deleteFile } from "@/lib/storage/files";
import { getClient, getDb } from "@/db";
import { gdprErasures } from "@/db/schema";
import { gt } from "drizzle-orm";
import { fileStorageConfigured } from "@/lib/compliance/documents";

/** Deletes one uploaded file. Indirected so a test can observe the keys handed
 * to storage without touching the disk (house seam, cf. __setRecomputeOnEvent). */
let blobDelete = (key: string): Promise<void> => deleteFile(key);
export function __setBlobDelete(fn: (url: string) => Promise<void>) {
  blobDelete = fn;
}

/**
 * Every table keyed by customer_key, ordered CHILD-BEFORE-PARENT so foreign
 * keys (email_events→campaign_sends, automation_actions→automation_enrollments)
 * hold during the delete. Extend this when a new customer_key table is added —
 * a missed table is a silent, audited-as-complete erasure gap.
 */
const CRM_TABLES = [
  // children first (FK dependents)
  "email_events",
  "campaign_sends",
  "automation_actions",
  "automation_enrollments",
  // communications & interactions
  "messages",
  "calls",
  "complaints",
  "chat_sessions",
  "documents",
  "customer_samples",
  "customer_training",
  "tracking_events",
  // The store's own event timeline. Keyed by the subject's normalised email and
  // retained 400 days, so an erasure that skipped it left the address readable
  // for over a year — and worse than dormant: the automation engine enrols from
  // `SELECT DISTINCT customer_key FROM store_events`, so a surviving row can
  // re-enrol an erased person into marketing. Nothing rebuilds this table from
  // Woo (it is append-only from the plugin push), so the "erase it in the source
  // system" remedy that covers woo_orders below cannot reach it.
  "store_events",
  // Staff bell notifications. These are ABOUT the subject even though they are
  // addressed to a colleague: "New email from Jane Doe" plus 140 characters of
  // what she actually wrote, and her percent-encoded address in `href` — the
  // very form the error_logs redaction below goes to lengths to scrub. The
  // table had no customer_key at all until v0.5.230, which is why it escaped
  // both this sweep AND the schema-driven test that walks information_schema
  // for tables holding a subject: there was nothing for either to match on.
  "notifications",
  "calendar_events",
  "push_subscriptions",
  "omnisend_contacts",
  "omnisend_push_state",
  "segment_members",
  "lead_prospects",
  // CRM record
  "customer_ai_summary",
  "notes",
  "tasks",
  "deals",
  "customer_tags",
  "customer_ownership",
  "customer_contact",
  "customer_profile",
  // Woo-derived rollups (rebuilt by recompute; cleared so the contact vanishes now)
  "customer_product_stats",
  "customer_metrics",
  // The record of what the app PREDICTED about this person and what they then
  // did — a reorder date, a churn probability, a forecast of their next twelve
  // months' spend. It is append-only and deliberately NOT rebuilt by recompute
  // (the whole point is that a rebuild cannot rewrite its own history), so
  // unlike the two rollups above nothing would ever clear these rows on their
  // own. Profiling output about an identified person is personal data in its
  // own right, and it is keyed by their email.
  "prediction_log",
  // What Janus, the inside brain, recorded about this person: every time it
  // looked at them, and every action it proposed for them — a proposed message
  // holds their address and the words written to them. Rows that name the person
  // ONLY inside a json payload (a bulk proposal lists many customers and has no
  // customer_key) are swept separately below; see JANUS_JSON_TABLES.
  "agent_activity",
  "agent_proposals",
] as const;

/**
 * Janus's tables also hold customer keys INSIDE json: a bulk proposal's payload
 * is a list of addresses, on a row whose customer_key is NULL. The schema-driven
 * erasure test walks `customer_key` columns and cannot see those, so they are
 * matched here on the key as a whole quoted json string — `"ana@x.com"` — which
 * a longer address containing it (`"diana@x.com"`) does not match. position(),
 * not LIKE, so nothing in an address is read as a wildcard.
 */
const JANUS_JSON_TABLES = [
  { table: "agent_activity", column: "args" },
  { table: "agent_proposals", column: "payload" },
] as const;
const janusJsonMention = (column: string, param: string) => `position('"' || lower(${param}) || '"' in lower(${column}::text)) > 0`;

/** Tables that also hold a bare `email` for rows never matched to a contact. */
const EMAIL_FALLBACK_TABLES = ["landing_submissions", "invoices", "payment_links"] as const;

/**
 * The two forms of a customer key as it appears inside a notification `href`.
 *
 * `encoded` is what the emitter wrote (`jane@x.com` → `jane%40x.com`). `like` is
 * that same string with LIKE's metacharacters escaped — mandatory, because the
 * encoded form of every email contains `%`, which LIKE reads as "any run of
 * characters". Interpolating `encoded` into a LIKE pattern is the bug fixed in
 * v0.5.234; it is spelled out here so a third caller can't reintroduce it.
 */
function hrefKeyForms(customerKey: string): { encoded: string; like: string } {
  const encoded = encodeURIComponent(customerKey);
  return { encoded, like: encoded.replace(/[\\%_]/g, (ch) => `\\${ch}`) };
}

/**
 * Finds bell notifications about a subject whose row predates
 * `notifications.customer_key` (v0.5.230) and so carries NULL there — matched on
 * the percent-encoded address the href still holds.
 *
 * ONE definition, used by BOTH erasure and the subject-access export. They were
 * written separately and immediately diverged: erasure grew this sweep, the
 * export kept reading `customer_key` alone, and the file's own rule — export ⊇
 * erasure, asserted in six comments — quietly stopped holding for this table.
 * Someone asking what you hold about them was shown less than the app would
 * delete, which is the same disclosure failure in the opposite direction.
 *
 * Takes placeholder names rather than an index so each caller can bind at
 * whatever position suits its own query.
 */
function legacyNotificationHrefSql(encodedParam: string, likeParam: string): string {
  return `customer_key IS NULL
            AND (href = '/contacts/' || ${encodedParam}
                 OR href LIKE '/contacts/' || ${likeParam} || '/%'
                 OR href LIKE '/contacts/' || ${likeParam} || '?%')`;
}

export async function gdprExport(customerKey: string): Promise<Record<string, unknown>> {
  const c = getClient();
  const q = async (sql: string, params: unknown[] = [customerKey]) => (await c.query(sql, params)).rows;
  // Resolved exactly as gdprDelete does: communications ingested before the person
  // was matched to a contact keep customer_key NULL and carry only their raw
  // email/phone. Erasure sweeps those by identifier, so the SAR must disclose them
  // by the same identifier — otherwise we delete more than we ever showed.
  const contact = (
    await c.query<{ phone: string | null }>(`SELECT phone FROM customer_contact WHERE customer_key = $1`, [customerKey])
  ).rows[0];
  const phone = contact?.phone?.trim() || null;
  const ident = [customerKey, phone];
  return {
    customerKey,
    exportedAt: new Date().toISOString(),
    metrics: await q("SELECT * FROM customer_metrics WHERE customer_key = $1"),
    contact: await q("SELECT * FROM customer_contact WHERE customer_key = $1"),
    profile: await q("SELECT * FROM customer_profile WHERE customer_key = $1"),
    ownership: await q("SELECT * FROM customer_ownership WHERE customer_key = $1"),
    tags: await q("SELECT tag, created_at FROM customer_tags WHERE customer_key = $1"),
    notes: await q("SELECT * FROM notes WHERE customer_key = $1"),
    tasks: await q("SELECT * FROM tasks WHERE customer_key = $1"),
    deals: await q("SELECT * FROM deals WHERE customer_key = $1"),
    aiSummary: await q("SELECT * FROM customer_ai_summary WHERE customer_key = $1"),
    productStats: await q("SELECT * FROM customer_product_stats WHERE customer_key = $1"),
    // Automated profiling: what the app predicted about this person and how it
    // turned out. Erasure clears prediction_log, so by this file's own rule
    // (export ⊇ erasure) the SAR has to disclose it — otherwise we delete more
    // than we ever showed. It is also the disclosure a subject is most entitled
    // to: Article 15(1)(h) covers the existence of automated decision-making and
    // meaningful information about the logic involved, which is exactly what
    // `basis` holds alongside each prediction.
    predictions: await q("SELECT * FROM prediction_log WHERE customer_key = $1 ORDER BY made_at"),
    // Matched rows PLUS the still-unmatched (customer_key NULL) remainder erasure
    // sweeps by email/phone — `customer_key IS NULL` guards against disclosing a
    // different contact's rows, mirroring gdprDelete's sweep exactly.
    messages: await q(
      `SELECT id, channel, direction, to_addr, from_addr, subject, body, status, created_at FROM messages
        WHERE customer_key = $1
           OR (customer_key IS NULL AND (lower(from_addr) = $1 OR lower(to_addr) = $1))
           OR ($2::text IS NOT NULL AND customer_key IS NULL AND (from_addr = $2 OR to_addr = $2))
        ORDER BY created_at`,
      ident,
    ),
    // Disclose the transcript + AI insight fields too: erasure deletes the whole
    // calls row, so a SAR that showed only the metadata under-disclosed what it
    // was deleting (audit 2026-07-24 #9).
    calls: await q(
      `SELECT id, direction, client_number, from_number, status, duration_sec, recording_url,
              transcript, transcript_status, ai_summary, ai_sentiment, ai_action_items, ai_follow_up, ai_at, created_at
         FROM calls
        WHERE customer_key = $1
           OR ($2::text IS NOT NULL AND customer_key IS NULL AND (client_number = $2 OR from_number = $2))
        ORDER BY created_at`,
      ident,
    ),
    complaints: await q("SELECT * FROM complaints WHERE customer_key = $1"),
    documents: await q("SELECT id, filename, url, created_at FROM documents WHERE customer_key = $1"),
    samples: await q("SELECT * FROM customer_samples WHERE customer_key = $1"),
    training: await q("SELECT * FROM customer_training WHERE customer_key = $1"),
    calendarEvents: await q("SELECT id, title, starts_at, ends_at FROM calendar_events WHERE customer_key = $1"),
    trackingEvents: await q("SELECT * FROM tracking_events WHERE customer_key = $1"),
    storeEvents: await q(
      "SELECT id, event, entity_id, meta, occurred_at FROM store_events WHERE customer_key = $1 ORDER BY occurred_at",
    ),
    // Disclosable under Art. 15 like any other record about them: the title and
    // body quote their name and their own words back at a member of staff.
    //
    // Second branch: rows written before notifications.customer_key existed carry
    // NULL there and are reachable only through the href — erasure has swept
    // those since v0.5.230, but this query did not, so the SAR under-disclosed
    // exactly the rows the app was deleting. Same predicate, same escaping.
    notifications: await q(
      `SELECT id, type, title, body, created_at FROM notifications
        WHERE customer_key = $1 OR (${legacyNotificationHrefSql("$2", "$3")})
        ORDER BY created_at`,
      [customerKey, hrefKeyForms(customerKey).encoded, hrefKeyForms(customerKey).like],
    ),
    landingSubmissions: await q("SELECT * FROM landing_submissions WHERE customer_key = $1 OR email = $1"),
    invoices: await q("SELECT * FROM invoices WHERE customer_key = $1 OR email = $1"),
    paymentLinks: await q("SELECT * FROM payment_links WHERE customer_key = $1 OR email = $1"),
    campaignSends: await q("SELECT id, campaign_id, status, sent_at FROM campaign_sends WHERE customer_key = $1"),
    emailEvents: await q("SELECT id, type, url, created_at FROM email_events WHERE customer_key = $1"),
    automationEnrollments: await q("SELECT id, automation_id, status, enrolled_at FROM automation_enrollments WHERE customer_key = $1"),
    // §15 SAR must disclose everything §17 erasure deletes — these tables are in
    // CRM_TABLES (erased) so the export bundle has to include them too, else the
    // app under-discloses on access while fully deleting.
    automationActions: await q("SELECT * FROM automation_actions WHERE customer_key = $1"),
    chatSessions: await q(
      `SELECT * FROM chat_sessions
        WHERE customer_key = $1 OR (customer_key IS NULL AND lower(visitor_email) = $1)`,
    ),
    // Anonymous live-chat message bodies carry customer_key=NULL and no from/to
    // address, so the `messages` disclosure above (keyed by customer_key/addr)
    // missed them — yet erasure now deletes them by session. Disclose them by the
    // same session link so the SAR matches what erasure removes (audit #3).
    chatMessages: await q(
      `SELECT m.id, m.session_id, m.direction, m.body, m.status, m.created_at FROM messages m
        WHERE m.channel = 'chat' AND m.session_id IN (
           SELECT id FROM chat_sessions WHERE customer_key = $1 OR (customer_key IS NULL AND lower(visitor_email) = $1)
        ) ORDER BY m.created_at`,
    ),
    // Conversation workflow rows (assignment/done state + per-user read marks) are
    // keyed by (kind='customer', ref_key=customer_key) and are erased (audit C1),
    // so the SAR must disclose them too (audit #24).
    conversationStates: await q(`SELECT * FROM conversation_states WHERE kind = 'customer' AND ref_key = $1`),
    // What Janus recorded about the person, including bulk proposals that only
    // list them inside the payload. Erased below, so disclosed here.
    janusActivity: await q(
      `SELECT id, at, tool, outcome, summary, args FROM agent_activity
        WHERE customer_key = $1 OR ${janusJsonMention("args", "$1")} ORDER BY id`,
    ),
    janusProposals: await q(
      `SELECT id, created_at, tool, title, payload, reason, status, decided_at, decision_note FROM agent_proposals
        WHERE customer_key = $1 OR ${janusJsonMention("payload", "$1")} ORDER BY id`,
    ),
    // Erasure removes these, so the SAR must disclose them — export ⊇ erasure.
    orderDrafts: await q(`SELECT * FROM order_drafts WHERE customer_key = $1`),
    orderDraftItems: await q(
      `SELECT i.* FROM order_draft_items i
         JOIN order_drafts d ON d.id = i.draft_id
        WHERE d.customer_key = $1`,
    ),
    conversationReads: await q(`SELECT * FROM conversation_reads WHERE kind = 'customer' AND ref_key = $1`),
    // Erasure deletes the alias mapping (keyed old_key/new_key, not customer_key),
    // so the SAR has to disclose it too.
    aliases: await q("SELECT * FROM customer_aliases WHERE old_key = $1 OR new_key = $1"),
    leadProspects: await q("SELECT * FROM lead_prospects WHERE customer_key = $1"),
    pushSubscriptions: await q("SELECT * FROM push_subscriptions WHERE customer_key = $1"),
    omnisendContact: await q("SELECT * FROM omnisend_contacts WHERE customer_key = $1"),
    omnisendPushState: await q("SELECT * FROM omnisend_push_state WHERE customer_key = $1"),
    segmentMembers: await q("SELECT * FROM segment_members WHERE customer_key = $1"),
    orders: await q("SELECT * FROM woo_orders WHERE email_normalized = $1 ORDER BY date_created"),
    orderItems: await q(
      "SELECT i.* FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id WHERE o.email_normalized = $1",
    ),
    // The registration push writes a woo_customers row (username + billing/shipping
    // address + phone in `raw`) — the only place that PII is held for a registered
    // NON-buyer, so a SAR must disclose it too, not just woo_orders (audit 2026-07-25).
    wooCustomers: await q(
      "SELECT id, email, first_name, last_name, username, date_created, raw FROM woo_customers WHERE email_normalized = $1",
    ),
  };
}

export async function gdprDelete(
  customerKey: string,
  opts: { erasedByUserId?: number | null; journal?: boolean } = {},
): Promise<Record<string, number>> {
  const c = getClient();
  const out: Record<string, number> = {};
  // Identifiers that pre-contact rows (customer_key NULL) carry under channel-
  // specific columns — captured BEFORE the loop deletes the contact record they
  // sit on, so the identifier sweep below still has the subject's phone.
  const contact = (
    await c.query<{ phone: string | null }>(`SELECT phone FROM customer_contact WHERE customer_key = $1`, [customerKey])
  ).rows[0];
  const phone = contact?.phone?.trim() || null;

  // Uploaded FILES, before the loop below deletes the rows that point at them.
  //
  // Deleting the `documents` row alone left the object in Blob storage — and,
  // because that row held the only `url`/`pathname` we ever stored, nothing in
  // the app could reach it again to delete it later. The subject's identity
  // scan therefore outlived their erasure permanently, with their email address
  // sitting in the blob pathname (uploads key on `customers/<email>/…`), while
  // the route audited the erasure as complete.
  //
  // Best-effort, exactly like the single-document DELETE route: a Blob outage
  // must not abort a legal erasure of the database. What it must not do is fail
  // SILENTLY — a swallowed failure here is the difference between "the file is
  // gone" and "we believe the file is gone", so a failure is counted and logged.
  let blobsDeleted = 0;
  let blobsFailed = 0;
  const { rows: docs } = await c.query<{ url: string | null }>(
    `SELECT url FROM documents WHERE customer_key = $1`,
    [customerKey],
  );
  if (docs.length && fileStorageConfigured()) {
    for (const d of docs) {
      if (!d.url) continue;
      try {
        await blobDelete(d.url);
        blobsDeleted++;
      } catch (e) {
        blobsFailed++;
        console.error("[gdpr] document blob delete failed — file survives erasure:", e);
      }
    }
  }
  out.document_files = blobsDeleted;
  if (blobsFailed) out.document_files_failed = blobsFailed;

  for (const t of CRM_TABLES) {
    const { rows } = await c.query(`DELETE FROM ${t} WHERE customer_key = $1 RETURNING 1`, [customerKey]);
    out[t] = rows.length;
  }
  for (const t of EMAIL_FALLBACK_TABLES) {
    const { rows } = await c.query(`DELETE FROM ${t} WHERE customer_key = $1 OR email = $1 RETURNING 1`, [customerKey]);
    out[t] = rows.length;
  }
  // Janus's records that name the person only inside json (see JANUS_JSON_TABLES).
  // The whole row goes: a bulk proposal with one address removed would no longer
  // be the request a person was asked to approve.
  for (const { table, column } of JANUS_JSON_TABLES) {
    const { rows } = await c.query(`DELETE FROM ${table} WHERE ${janusJsonMention(column, "$1")} RETURNING 1`, [customerKey]);
    out[`${table}_json`] = rows.length;
  }
  // Communications ingested before the person was ever matched to a contact keep
  // their email/phone (and message body/transcript) with customer_key NULL — the
  // loop above erased only the MATCHED rows. Sweep the still-unmatched remainder
  // by the subject's own identifiers (customer_key IS NULL guards against touching
  // rows attributed to a different contact) so an erasure the audit records as
  // complete really is. Exact-string phone match is conservative — it can only
  // ever hit this subject's own number. (customerKey is the normalized, lowercased
  // email, so email columns are compared with lower().)
  const em = await c.query(
    `DELETE FROM messages WHERE customer_key IS NULL AND (lower(from_addr) = $1 OR lower(to_addr) = $1) RETURNING 1`,
    [customerKey],
  );
  out.messages += em.rows.length;
  // Anonymous live-chat messages carry customer_key=NULL, channel='chat', a
  // session_id and PII in the body but NO from/to address, so every sweep above
  // missed them — only the chat_sessions row was deleted, orphaning the whole
  // transcript forever while erasure reported complete (audit 2026-07-24 #3).
  // Delete them by their session BEFORE removing the sessions (session_id has no
  // FK cascade). Matched (customer_key=$1) sessions were already cleared by the
  // CRM_TABLES loop; this catches the NULL-key sessions still keyed by email.
  const chatMsg = await c.query(
    `DELETE FROM messages WHERE channel = 'chat' AND session_id IN (
        SELECT id FROM chat_sessions WHERE customer_key = $1 OR (customer_key IS NULL AND lower(visitor_email) = $1)
      ) RETURNING 1`,
    [customerKey],
  );
  out.messages += chatMsg.rows.length;
  // Bell notifications written BEFORE notifications.customer_key existed
  // (v0.5.230) carry NULL there, so the CRM_TABLES sweep above cannot see them —
  // but their href still holds the subject's percent-encoded address, which is
  // exactly how the row got flagged in the first place. Match that. Anchored to
  // the /contacts/ prefix and to the whole segment so it can only ever hit this
  // subject: a bare LIKE '%…%' on an encoded email would also match a longer
  // address that contains it.
  // The escaping this depends on, and the predicate itself, are shared with
  // gdprExport — see legacyNotificationHrefSql. The `%` in every encoded email
  // is a LIKE wildcard, which is how the first version of this sweep could
  // delete a DIFFERENT person's notifications (fixed v0.5.234).
  const href = hrefKeyForms(customerKey);
  const oldNotifs = await c.query(
    `DELETE FROM notifications WHERE ${legacyNotificationHrefSql("$1", "$2")} RETURNING 1`,
    [href.encoded, href.like],
  );
  out.notifications = (out.notifications ?? 0) + oldNotifs.rows.length;
  const ecs = await c.query(
    `DELETE FROM chat_sessions WHERE customer_key IS NULL AND lower(visitor_email) = $1 RETURNING 1`,
    [customerKey],
  );
  out.chat_sessions += ecs.rows.length;
  if (phone) {
    const pm = await c.query(
      `DELETE FROM messages WHERE customer_key IS NULL AND (from_addr = $1 OR to_addr = $1) RETURNING 1`,
      [phone],
    );
    out.messages += pm.rows.length;
    const pc = await c.query(
      `DELETE FROM calls WHERE customer_key IS NULL AND (client_number = $1 OR from_number = $1) RETURNING 1`,
      [phone],
    );
    out.calls += pc.rows.length;
  }
  // Quotes hold the subject's email, their notes and — since delivery lines — a
  // postal address, name and phone. Line items hang off the draft with no
  // customer_key of their own, so they must go first or they'd be orphaned.
  const draftIds = await c.query<{ id: number }>(`SELECT id FROM order_drafts WHERE customer_key = $1`, [customerKey]);
  if (draftIds.rows.length) {
    const ids = draftIds.rows.map((r) => Number(r.id));
    const di = await c.query(`DELETE FROM order_draft_items WHERE draft_id = ANY($1::int[]) RETURNING 1`, [ids]);
    out.order_draft_items = di.rows.length;
    const dd = await c.query(`DELETE FROM order_drafts WHERE id = ANY($1::int[]) RETURNING 1`, [ids]);
    out.order_drafts = dd.rows.length;
  } else {
    out.order_draft_items = 0;
    out.order_drafts = 0;
  }
  // Alias mapping is keyed on old_key/new_key, not customer_key.
  const aliases = await c.query(`DELETE FROM customer_aliases WHERE old_key = $1 OR new_key = $1 RETURNING 1`, [customerKey]);
  out.customer_aliases = aliases.rows.length;
  // Diagnostics keep PII too: an error message like "[omnisend] push failed for
  // jane@x.com", or a breadcrumb trail carrying her name. Those rows have no
  // customer_key so every sweep above misses them, and a recurring fingerprint
  // keeps refreshing last_seen_at, so it never ages out of the 90-day purge
  // either — the subject's email would outlive the erasure indefinitely. Redact
  // rather than delete: the defect the row records is not personal data, and
  // dropping it would blind the error log for everyone else.
  // Both forms matter. A client error row's `page` is a pathname, so the subject's
  // email arrives percent-encoded there ("/contacts/jane%40example.com") — and the
  // breadcrumb trail repeats it. Matching only the plain form would report the
  // erasure complete while leaving the email fully readable in Super Admin →
  // Errors. `page` is scrubbed too, for the same reason.
  const encodedKey = encodeURIComponent(customerKey);
  const scrub = (col: string) => `replace(replace(${col}, $1::text, '<erased>'), $2::text, '<erased>')`;
  const hit = (col: string) => `position($1::text in ${col}) > 0 OR position($2::text in ${col}) > 0`;
  const redacted = await c.query(
    `UPDATE error_logs
        SET message     = ${scrub("message")},
            stack       = ${scrub("coalesce(stack, '')")},
            page        = ${scrub("coalesce(page, '')")},
            breadcrumbs = ${scrub("coalesce(breadcrumbs::text, 'null')")}::jsonb,
            meta        = ${scrub("coalesce(meta::text, 'null')")}::jsonb
      WHERE ${hit("message")}
         OR ${hit("coalesce(stack, '')")}
         OR ${hit("coalesce(page, '')")}
         OR ${hit("coalesce(breadcrumbs::text, '')")}
         OR ${hit("coalesce(meta::text, '')")}
      RETURNING 1`,
    [customerKey, encodedKey],
  );
  out.error_logs = redacted.rows.length;
  // Conversation workflow rows key by (kind='customer', ref_key = customer_key) —
  // ref_key, not customer_key, so the schema-driven sweep above misses them
  // (audit C1). The ref_key IS the subject's identifier: erase them too.
  const cs = await c.query(`DELETE FROM conversation_states WHERE kind = 'customer' AND ref_key = $1 RETURNING 1`, [customerKey]);
  out.conversation_states = cs.rows.length;
  const cr = await c.query(`DELETE FROM conversation_reads WHERE kind = 'customer' AND ref_key = $1 RETURNING 1`, [customerKey]);
  out.conversation_reads = cr.rows.length;
  // Journal the erasure (audit C3) so it survives a backup restore: restore is
  // upsert-only, so replaying an archive taken before this erasure resurrects the
  // subject's PII — the restore path re-applies every erasure recorded after the
  // archive's snapshot. `journal:false` lets that re-apply run WITHOUT writing a
  // fresh journal row (the original stands). Best-effort: a journal-write failure
  // must not make the caller think the deletion above didn't happen.
  if (opts.journal !== false) {
    try {
      const db = await getDb();
      await db.insert(gdprErasures).values({
        customerKey,
        erasedByUserId: opts.erasedByUserId ?? null,
        rowCounts: out,
      });
    } catch (err) {
      console.error("[gdpr] erasure journal write failed (deletion still applied):", err);
    }
  }
  return out;
}

export interface ErasureRecord {
  customerKey: string;
  erasedAt: Date | null;
  erasedByUserId: number | null;
  rowCounts: Record<string, number>;
}

/** Erasures journalled STRICTLY AFTER `since` — the subjects a restore replaying
 * an archive snapshotted at `since` would resurrect (audit C3). Newest first. */
/**
 * Every key that has been erased — the SUPPRESSION list.
 *
 * `gdpr_erasures` exists to keep a person erased, and until v0.5.230 it was
 * read by exactly one thing: backup restore. Nothing on the way IN consulted it.
 * So an Omnisend subscriber import re-created a contact the same admin had
 * erased the week before: the import builds its "already have them" set from
 * customer_metrics, the erasure had removed that row, and the charter forbids
 * the app deleting them from Omnisend — so the source still had them and
 * happily handed them back, complete with name, phone, city and postcode. The
 * erasure was journalled as complete and silently undone, with no audit entry.
 *
 * Any path that CREATES a contact from an external source must consult this.
 */
export async function erasedKeys(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.select({ k: gdprErasures.customerKey }).from(gdprErasures);
  return new Set(rows.map((r) => (r.k ?? "").toLowerCase()).filter(Boolean));
}

export async function erasuresSince(since: Date): Promise<ErasureRecord[]> {
  const db = await getDb();
  const rows = await db.select().from(gdprErasures).where(gt(gdprErasures.erasedAt, since));
  return rows
    .map((r) => ({
      customerKey: r.customerKey,
      erasedAt: r.erasedAt,
      erasedByUserId: r.erasedByUserId,
      rowCounts: (r.rowCounts ?? {}) as Record<string, number>,
    }))
    .sort((a, b) => (b.erasedAt?.getTime() ?? 0) - (a.erasedAt?.getTime() ?? 0));
}
