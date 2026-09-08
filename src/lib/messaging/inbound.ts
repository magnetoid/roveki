/** Store an inbound message (webhook or IMAP) into the unified inbox and match
 * it to a customer by email, phone, or (for Telegram) the chat id of a message
 * already linked to a customer. Inbound = direction "in". */
import { getClient, getDb } from "@/db";
import { messages } from "@/db/schema";
import { bustCache } from "@/lib/cache";
import { notifySafe } from "@/lib/messaging/notify";
import { classifyConsentKeyword, applyInboundConsent, consentKeyForPhone } from "@/lib/messaging/consent";
import { emailOrNull as normEmail } from "@/lib/normalize";
import { htmlToText } from "@/lib/html";
import { getVoiceSettings } from "@/lib/settings";

/** A short, human-readable preview of an inbound body for a notification.
 *
 * MUST strip HTML: an inbound EMAIL body is HTML, so the raw first 140 chars are
 * markup — `<p>Hi, I'd like to…`. That one string is read in three places (the
 * bell row, the OS push, and the contact-page timeline's "Push sent" event, which
 * renders it as plain text), so skipping this leaks tags into all three. */
function previewOf(body: string | null | undefined): string | null {
  return htmlToText(body ?? "").replace(/\s+/g, " ").trim().slice(0, 140) || null;
}

/** Strip NUL bytes. Postgres `text` rejects U+0000, so a single message whose
 * decoded subject/body/address contains one (malformed MIME, some spam) throws
 * on INSERT — and under the UID-watermark poller that deterministic failure
 * pins the watermark and silently halts ingestion of all newer mail. Removing
 * NUL keeps the message ingestible; nothing legitimate carries an embedded NUL. */
export function stripNul<T extends string | null | undefined>(s: T): T {
  return (typeof s === "string" ? (s.replace(/\u0000/g, "") as T) : s);
}

function normPhone(p?: string | null): string | null {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 7 ? d : null;
}

/**
 * Honour an inbound opt-out/opt-in (PECR). A bare STOP/START on sms/whatsapp is
 * translated into the "Do not contact" tag so `canContact` blocks (or unblocks)
 * every channel — otherwise a running automation keeps sending after a STOP.
 *
 * Deliberately runs BEFORE the dedup + insert in storeInbound, and deliberately
 * does NOT catch. Both matter:
 *  - Not catching means a failed consent write surfaces as a non-2xx, so Twilio
 *    retries. Swallowing it returned 200, which tells Twilio the STOP was handled
 *    — the same trap the webhook already guards against for a form-parse failure
 *    ("must NOT return 200 — Twilio would … never retry").
 *  - Running FIRST is what makes that retry work. The dedup below returns early
 *    once the message row exists, so consent placed after it could never be
 *    reached on a retry — the STOP would be lost permanently. Applying the tag is
 *    idempotent, so re-running it on a retry is free.
 *
 * The consent WRITE must not ride on the display-level `customerKey`, which is a
 * fuzzy (non-deterministic) suffix match: silently opting the WRONG contact out of
 * everything is worse than missing a STOP. Re-resolve to a UNIQUE match.
 */
export async function applyInboundConsentIfEnabled(m: InboundMessage): Promise<void> {
  if (m.channel !== "sms" && m.channel !== "whatsapp") return;
  const keyword = classifyConsentKeyword(m.consentText ?? m.body);
  if (!keyword) return;
  // Opt-out (Settings → Twilio). Off = consent is mastered elsewhere; Twilio's own
  // Advanced Opt-Out still blocks the carrier-level send either way.
  if (!(await getVoiceSettings()).inboundConsentKeywords) return;
  const consentKey = await consentKeyForPhone(m.from);
  if (!consentKey) {
    console.warn("[inbound] STOP/START from an ambiguous or unknown number — consent not auto-applied");
    return;
  }
  await applyInboundConsent(consentKey, keyword, m.channel);
}

/** Best-effort customer match: exact email (customer_key) or phone last-9-digits. */
async function matchCustomer(opts: { email?: string | null; phone?: string | null }): Promise<string | null> {
  const c = getClient();
  const email = normEmail(opts.email);
  if (email) {
    const { rows } = await c.query("select customer_key from customer_metrics where customer_key = $1 limit 1", [email]);
    if (rows[0]) return rows[0].customer_key as string;
    // The email may belong to a contact that was merged away — follow the alias.
    const alias = await c.query(
      `select a.new_key from customer_aliases a
       join customer_metrics m on m.customer_key = a.new_key
       where a.old_key = $1 limit 1`,
      [email],
    );
    if (alias.rows[0]) return alias.rows[0].new_key as string;
  }
  const phone = normPhone(opts.phone);
  if (phone) {
    const last = `%${phone.slice(-9)}`;
    const { rows } = await c.query(
      "select customer_key from customer_contact where regexp_replace(coalesce(phone,''), '\\D', '', 'g') like $1 limit 1",
      [last],
    );
    if (rows[0]) return rows[0].customer_key as string;
  }
  return null;
}

export interface InboundMessage {
  channel: string; // sms | whatsapp | telegram | email
  from?: string | null;
  to?: string | null;
  subject?: string | null;
  body: string;
  /** Original HTML (inbound email), kept for a rich sandboxed preview. */
  html?: string | null;
  /** The untouched provider text for consent-keyword classification — `body`
   * may carry appended media URLs that would defeat an exact STOP/START match. */
  consentText?: string | null;
  externalId?: string | null;
  /** Set when this email arrived on a PRIVATE per-user mailbox (email_accounts.id);
   * null/omitted = shared org mailbox (or a non-email channel). */
  mailboxId?: number | null;
  /** The owner of a private mailbox — notified instead of the account owner. */
  ownerUserId?: number | null;
}

/** Channel-aware customer matching.
 *
 * - email: match `from` against customer_metrics.customer_key (an email).
 * - telegram: `from` is a DISPLAY NAME (never a phone/email), and the Telegram
 *   chat id travels in `to`/to_addr. Match by a previous telegram message that
 *   was already linked to a customer for the same chat id; only fall back to
 *   phone matching when `from` actually looks like a phone number.
 * - sms/whatsapp (and anything else): `from` is a phone number.
 */
async function matchInbound(m: InboundMessage): Promise<string | null> {
  if (m.channel === "email") return matchCustomer({ email: m.from });
  if (m.channel === "telegram") {
    const chatId = m.to?.trim();
    if (chatId) {
      const c = getClient();
      const { rows } = await c.query(
        `select customer_key from messages
         where channel = 'telegram' and to_addr = $1 and customer_key is not null
         order by created_at desc limit 1`,
        [chatId],
      );
      if (rows[0]) return rows[0].customer_key as string;
    }
    return normPhone(m.from) ? matchCustomer({ phone: m.from }) : null;
  }
  return matchCustomer({ phone: m.from });
}

export async function storeInbound(m: InboundMessage): Promise<{ id: number; customerKey: string | null }> {
  const db = await getDb();
  const customerKey = await matchInbound(m);

  // FIRST — before the dedup/insert below can early-return past it. See the
  // function's own comment: this is what makes a STOP survive a failed write.
  await applyInboundConsentIfEnabled(m);

  // Idempotent ingest: an interrupted IMAP poll (message stored but not yet
  // flagged \\Seen, or the function timed out) re-fetches the same message next
  // tick. If this provider message id was already stored for this mailbox, return
  // it instead of inserting a duplicate. (IS NOT DISTINCT FROM matches null↔null.)
  if (m.externalId) {
    const { rows } = await getClient().query<{ id: number }>(
      `SELECT id FROM messages
        WHERE direction = 'in' AND external_id = $1 AND mailbox_id IS NOT DISTINCT FROM $2::int
        LIMIT 1`,
      [m.externalId, m.mailboxId ?? null],
    );
    if (rows[0]) return { id: rows[0].id, customerKey };
  }
  // onConflictDoNothing closes the SELECT→INSERT race above: a concurrent ingest
  // of the same provider message (Twilio webhook retry, overlapping IMAP polls)
  // hits the messages_inbound_external_uq partial unique index instead of
  // inserting a duplicate — and the loser must NOT re-run the consent/notify
  // side effects below, mirroring the early-return dedup path.
  const inserted = await db
    .insert(messages)
    .values({
      customerKey,
      channel: m.channel,
      direction: "in",
      // NUL-strip every text field: U+0000 anywhere (address, subject, body, html)
      // makes the INSERT throw and, under the watermark poller, pins ingestion.
      fromAddr: stripNul(m.from) ?? null,
      toAddr: stripNul(m.to) ?? null,
      subject: stripNul(m.subject) ?? null,
      body: stripNul((m.body || "").slice(0, 8000)),
      // Cap generously: cid: inline images are rewritten to data URIs upstream
      // (bounded to ~768 KB total), so keep room for those plus the base markup.
      html: typeof m.html === "string" && m.html.trim() ? stripNul(m.html.slice(0, 1_100_000)) : null,
      status: "received",
      externalId: m.externalId ?? null,
      mailboxId: m.mailboxId ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: messages.id });
  if (!inserted.length && m.externalId) {
    const { rows } = await getClient().query<{ id: number }>(
      `SELECT id FROM messages
        WHERE direction = 'in' AND external_id = $1 AND mailbox_id IS NOT DISTINCT FROM $2::int
        LIMIT 1`,
      [m.externalId, m.mailboxId ?? null],
    );
    return { id: rows[0]?.id ?? 0, customerKey };
  }
  const [row] = inserted;
  // onConflictDoNothing() matches ANY unique constraint; a suppressed insert for a
  // row with no externalId can't be recovered above, so treat it as a dedup no-op
  // rather than dereferencing an undefined row (which would 500 the webhook).
  if (!row) return { id: 0, customerKey };

  // A new inbound message appears in the contact's and their company's activity
  // feed — drop the company-insights cache so the feed isn't stale for its TTL.
  // Inbound has no audit() write, so unlike CRM mutations it wasn't busted (#28).
  await bustCache("company").catch(() => {});

  // Notify (best-effort — a notify failure must never break ingestion). Private
  // mailbox → its owner (this is their personal inbox); shared mailbox → the
  // matched customer's account owner, as before.
  if (m.mailboxId && m.ownerUserId) {
    try {
      const who = customerKey || (m.from ?? "someone");
      await notifySafe([m.ownerUserId], {
        type: "inbound_message",
        title: `New email from ${who}`,
        body: previewOf(m.body),
        href: customerKey ? `/contacts/${encodeURIComponent(customerKey)}` : "/inbox",
        // An UNMATCHED sender is the case that needs saying out loud. Their
        // address goes in the title and 140 characters of what they wrote goes in
        // the body, but the href falls back to /inbox — so notify() derives no
        // key and the row is unreachable by erasure. Not being a customer yet is
        // no reason to hold someone's words outside the reach of their own
        // request; the key IS the normalised address, so it works either way.
        about: customerKey || m.from?.trim().toLowerCase() || null,
      });
    } catch (err) {
      console.error("[inbound] owner notification failed:", err);
    }
  } else if (customerKey) {
    try {
      const { rows } = await getClient().query<{ assigned_user_id: number | null; name: string | null }>(
        `select o.assigned_user_id,
                nullif(trim(coalesce(cm.first_name,'')||' '||coalesce(cm.last_name,'')),'') as name
           from customer_ownership o
           left join customer_metrics cm on cm.customer_key = o.customer_key
          where o.customer_key = $1`,
        [customerKey],
      );
      const ownerId = rows[0]?.assigned_user_id;
      if (ownerId) {
        const who = rows[0]?.name || customerKey;
        await notifySafe([ownerId], {
          type: "inbound_message",
          title: `New ${m.channel} message from ${who}`,
          body: previewOf(m.body),
          // Matched conversations open on the customer profile (same href the inbox uses).
          href: `/contacts/${encodeURIComponent(customerKey)}`,
        });
      }
    } catch (err) {
      console.error("[inbound] owner notification failed:", err);
    }
  }
  return { id: row.id, customerKey };
}
