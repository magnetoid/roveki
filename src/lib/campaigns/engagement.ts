/**
 * Recipient engagement recording — the DB side behind the public
 * /api/public/e endpoints (open pixel, click redirect, one-click unsubscribe).
 *
 * Semantics: email_events is the append-only log (every hit); campaign_sends
 * carries FIRST-TOUCH timestamps and the campaigns counters count unique
 * recipients — both flip exactly once via `UPDATE … WHERE x IS NULL RETURNING`
 * so replays/prefetchers can never inflate the unique numbers. A click also
 * backfills the open (a click proves one) — Apple MPP suppressing the pixel
 * must not leave clicked-but-never-opened rows.
 *
 * Unsubscribe writes consent-off in OUR database only (the channel-scoped
 * "Unsubscribed: email" tag canContact honours) — Omnisend is never touched
 * (charter non-negotiable).
 */
import { getClient, getDb } from "@/db";
import { emailEvents } from "@/db/schema";
import { addSystemTag, listTags } from "@/lib/crm/tags";
import { EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { createNote } from "@/lib/crm/notes";
import { audit } from "@/lib/audit";

interface SendRow {
  id: number;
  campaignId: number;
  customerKey: string;
  toAddr: string | null;
}

async function loadSend(sendId: number): Promise<SendRow | null> {
  const { rows } = await getClient().query<SendRow>(
    `SELECT id, campaign_id AS "campaignId", customer_key AS "customerKey", to_addr AS "toAddr"
       FROM campaign_sends WHERE id = $1`,
    [sendId],
  );
  return rows[0] ?? null;
}

async function logEvent(send: SendRow, type: "open" | "click" | "unsubscribe", url: string | null, userAgent: string | null) {
  const db = await getDb();
  await db.insert(emailEvents).values({
    campaignId: send.campaignId,
    sendId: send.id,
    customerKey: send.customerKey,
    type,
    url,
    userAgent: userAgent?.slice(0, 300) ?? null,
  });
}

/** Set a first-touch timestamp once; bump the campaign's unique counter only
 * on that first transition. Column names are interpolated from a fixed map —
 * never from input. */
async function firstTouch(send: SendRow, tsCol: "opened_at" | "clicked_at" | "unsubscribed_at", counterCol: "open_count" | "click_count" | "unsubscribe_count"): Promise<boolean> {
  const client = getClient();
  const { rows } = await client.query(
    `UPDATE campaign_sends SET ${tsCol} = now(), updated_at = now()
      WHERE id = $1 AND ${tsCol} IS NULL RETURNING id`,
    [send.id],
  );
  if (!rows.length) return false;
  await client.query(`UPDATE campaigns SET ${counterCol} = ${counterCol} + 1, updated_at = now() WHERE id = $1`, [send.campaignId]);
  return true;
}

export async function recordOpen(sendId: number, userAgent: string | null): Promise<void> {
  const send = await loadSend(sendId);
  if (!send) return;
  await logEvent(send, "open", null, userAgent);
  await firstTouch(send, "opened_at", "open_count");
}

export async function recordClick(sendId: number, url: string, userAgent: string | null): Promise<void> {
  const send = await loadSend(sendId);
  if (!send) return;
  await logEvent(send, "click", url.slice(0, 2000), userAgent);
  await firstTouch(send, "clicked_at", "click_count");
  // A click proves an open even when the pixel was blocked/suppressed.
  await firstTouch(send, "opened_at", "open_count");
}

export interface UnsubscribeResult {
  customerKey: string;
  campaignId: number;
  /** False when this recipient had already unsubscribed (idempotent repeat). */
  changed: boolean;
}

export async function recordUnsubscribe(
  sendId: number,
  userAgent: string | null,
  ip: string | null,
  via: "one_click" | "page",
): Promise<UnsubscribeResult | null> {
  const send = await loadSend(sendId);
  if (!send) return null;

  // Write the enforceable consent tag FIRST. It's the only thing canContact
  // checks, so it must land before the (advisory) analytics first-touch — if a
  // later statement failed we must never leave a recorded-but-still-emailable
  // "phantom" unsubscribe. Idempotent, so a repeat unsubscribe is harmless.
  await addSystemTag(send.customerKey, EMAIL_UNSUBSCRIBED_TAG);

  const changed = await firstTouch(send, "unsubscribed_at", "unsubscribe_count");
  if (changed) await logEvent(send, "unsubscribe", null, userAgent);

  if (changed) {
    await audit({
      userId: null,
      action: "consent.opt_out",
      entity: "customer",
      entityId: send.customerKey,
      detail: { channel: "email", via: `unsubscribe_${via}`, campaignId: send.campaignId, sendId },
      ip,
    });
    // Best-effort activity note (notes require a human author — use the first
    // active admin as the system author, like the automation engine does).
    try {
      const { rows } = await getClient().query<{ id: number }>(
        "select id from users where active and role = 'admin' order by id limit 1",
      );
      const authorId = rows[0]?.id;
      if (authorId) {
        await createNote({
          authorId,
          entityType: "contact",
          entityId: send.customerKey,
          type: "note",
          body: `Unsubscribed from marketing email via the ${via === "one_click" ? "mailbox one-click" : "unsubscribe page"} link (campaign #${send.campaignId}).`,
          pinned: false,
          isPrivate: false,
          followUpAt: null,
        });
      }
    } catch (err) {
      console.error("[engagement] unsubscribe note failed (continuing):", err);
    }
  }
  return { customerKey: send.customerKey, campaignId: send.campaignId, changed };
}

export interface UnsubscribeState {
  maskedEmail: string;
  alreadyUnsubscribed: boolean;
}

/** Read-only state for the /unsubscribe confirm page — NEVER writes (mail
 * scanners prefetch GETs; only the explicit POST may act). */
export async function unsubscribeState(sendId: number): Promise<UnsubscribeState | null> {
  const send = await loadSend(sendId);
  if (!send) return null;
  const email = send.toAddr || send.customerKey;
  const tags = await listTags(send.customerKey);
  return { maskedEmail: maskEmail(email), alreadyUnsubscribed: tags.includes(EMAIL_UNSUBSCRIBED_TAG) };
}

function maskEmail(addr: string): string {
  const at = addr.indexOf("@");
  if (at <= 0) return "your email address";
  const local = addr.slice(0, at);
  const kept = local.slice(0, Math.min(2, local.length));
  return `${kept}${"•".repeat(Math.max(2, local.length - kept.length))}@${addr.slice(at + 1)}`;
}
