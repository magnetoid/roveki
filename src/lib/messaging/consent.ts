/**
 * Single source of truth for "are we allowed to message this customer right now?"
 * (§10/§23). Used by the inbox send route and the automation engine so the rule
 * can never drift between manual and automated sends. Must be re-checked at
 * actual send time — consent can change between enrollment and send.
 */
import { getClient } from "@/db";
import { listTags, addSystemTag, removeSystemTag } from "@/lib/crm/tags";
import { getOmnisendStatus, refreshOmnisendStatus } from "@/lib/omnisend/enrich";
import { audit } from "@/lib/audit";
import type { MessageChannel } from "@/lib/messaging";

// Re-exported, not redefined: the pure half lives in ./consent-reason so that
// client components can name a reason without importing this module, which
// pulls in @/db and therefore node-postgres. See that file's comment.
export { contactReasonMessage, type ContactReason } from "./consent-reason";
import type { ContactReason } from "./consent-reason";

/** The tag that represents an opt-out; `canContact` blocks on it for every channel. */
export const DO_NOT_CONTACT_TAG = "Do not contact";

/** Channel-scoped opt-out written by the email unsubscribe link (one-click or
 * page). Blocks EMAIL only — an email unsubscribe must not silence SMS/calls
 * the customer still wants. "Do not contact" remains the global kill-switch. */
export const EMAIL_UNSUBSCRIBED_TAG = "Unsubscribed: email";

// Standard SMS/WhatsApp opt-out and opt-in keywords (PECR). Compared against the
// whole trimmed message (normalized to letters only) so "stop by our clinic"
// (→ "stopbyourclinic") never counts as an opt-out — only a bare "STOP" does.
const OPT_OUT_KEYWORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout"]);
const OPT_IN_KEYWORDS = new Set(["start", "unstop", "optin"]);

export type ConsentKeyword = "opt_out" | "opt_in";

/** Classify a raw inbound message body as an opt-out / opt-in keyword, or null. */
export function classifyConsentKeyword(body: string): ConsentKeyword | null {
  const norm = (body || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!norm) return null;
  if (OPT_OUT_KEYWORDS.has(norm)) return "opt_out";
  if (OPT_IN_KEYWORDS.has(norm)) return "opt_in";
  return null;
}

/**
 * Resolve the customer a phone number belongs to, for a CONSENT decision. Uses
 * the same last-9-digit suffix match as inbound matching (it papers over +44/0
 * prefix differences) BUT requires it to be UNIQUE: if two contacts share the
 * suffix, we return null rather than guess, because silently opting the wrong
 * contact out of every channel is worse than missing one STOP. Returns null for
 * unknown/ambiguous numbers.
 */
export async function consentKeyForPhone(phone?: string | null): Promise<string | null> {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  const { rows } = await getClient().query(
    "select customer_key from customer_contact where regexp_replace(coalesce(phone,''), '\\D', '', 'g') like $1",
    [`%${digits.slice(-9)}`],
  );
  return rows.length === 1 ? (rows[0].customer_key as string) : null;
}

/** Resolve the consent subject for a typed email: the address IS the customer_key
 * unless that contact was merged away, in which case we follow the alias so the
 * gate reads the surviving contact's tags. */
export async function consentKeyForEmail(email: string): Promise<string | null> {
  const addr = email.trim().toLowerCase();
  if (!addr.includes("@")) return null;
  const { rows } = await getClient().query(
    "select new_key from customer_aliases where old_key = $1 limit 1",
    [addr],
  );
  return (rows[0]?.new_key as string) ?? addr;
}

/** Translate an inbound STOP/START into consent state: opt-out adds the
 * "Do not contact" tag (which `canContact` honours across every channel), opt-in
 * removes it — but only an auto-applied one (see removeSystemTag). Audited;
 * best-effort. */
export async function applyInboundConsent(
  customerKey: string,
  keyword: ConsentKeyword,
  channel: string,
): Promise<void> {
  if (keyword === "opt_out") await addSystemTag(customerKey, DO_NOT_CONTACT_TAG);
  else await removeSystemTag(customerKey, DO_NOT_CONTACT_TAG);
  await audit({
    userId: null,
    action: keyword === "opt_out" ? "consent.opt_out" : "consent.opt_in",
    entity: "customer",
    entityId: customerKey,
    detail: { channel, via: "inbound_keyword" },
  });
}

/** Every channel we can reach a customer on — the messaging channels PLUS voice
 * calls, which are governed by the same "Do not contact" opt-out (calls are the
 * most intrusive channel, so they must never sit outside the consent gate). */
export type ContactChannel = MessageChannel | "call";

export interface ContactDecision {
  ok: boolean;
  reason?: ContactReason;
}

/**
 * How old a mirrored Omnisend consent status may be before the gate re-reads it.
 *
 * Deliberately short. The cost of being wrong is asymmetric: a stale "subscribed"
 * means emailing someone who opted out, while a needless refresh costs one GET.
 * A row that has NEVER been synced is stale by definition — that is the case
 * where the mirror is silently empty and everything looks permitted.
 */
const CONSENT_MAX_AGE_MS = 6 * 3_600_000;

export function isConsentStale(omni: { syncedAt?: string | Date | null } | null, now = Date.now()): boolean {
  // NO ROW is not "stale" — it means this contact isn't in Omnisend at all. The
  // scheduled bulk pull covers every customer email, so an absent row is an
  // answer, not a gap. Treating it as stale would fire a lookup on every send to
  // every non-Omnisend contact, forever, and each would come back empty.
  if (!omni) return false;
  if (!omni.syncedAt) return true;
  const at = omni.syncedAt instanceof Date ? omni.syncedAt.getTime() : new Date(omni.syncedAt).getTime();
  return !Number.isFinite(at) || now - at > CONSENT_MAX_AGE_MS;
}

/** Block when tagged "Do not contact"; for email, also block when unsubscribed in Omnisend. */
export async function canContact(customerKey: string, channel: ContactChannel): Promise<ContactDecision> {
  const tags = await listTags(customerKey);
  if (tags.includes("Do not contact")) return { ok: false, reason: "do_not_contact" };
  if (channel === "email") {
    // Our own unsubscribe link (campaign footer / mailbox one-click) — checked
    // before the Omnisend mirror so it holds even with Omnisend disconnected.
    if (tags.includes(EMAIL_UNSUBSCRIBED_TAG)) return { ok: false, reason: "unsubscribed" };
    let omni = await getOmnisendStatus(customerKey);
    // Re-read from Omnisend when what we hold is old. The mirror is only
    // refreshed in bulk once a day, so without this a contact who unsubscribed
    // this morning would still be emailed this afternoon — the gate would be
    // deciding on yesterday's answer to a question the customer has since
    // re-answered. One GET, only for email, only when stale, and it falls back
    // to the mirror if Omnisend can't be reached.
    if (isConsentStale(omni)) {
      omni = (await refreshOmnisendStatus(customerKey)) ?? omni;
    }
    // The per-channel email status is authoritative (mirrors subscribers.ts,
    // which treats emailStatus ?? status as the real signal): the coarse
    // top-level `status` is often null even when the contact unsubscribed from
    // the email channel, so checking it alone would let opted-out contacts through.
    if (omni?.emailStatus === "unsubscribed" || omni?.status === "unsubscribed") {
      return { ok: false, reason: "unsubscribed" };
    }
  }
  return { ok: true };
}

/** A user-facing sentence for a blocked-contact reason (for API error responses). */

