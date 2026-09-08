import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getClient } from "@/db";
import { sendSms, sendWhatsApp, sendTelegram, sendEmail, sendEmailVia, type MessageChannel, type SendResult } from "@/lib/messaging";
import { deliverOutbound } from "@/lib/messaging/deliver";
import { canContact, contactReasonMessage, consentKeyForPhone, consentKeyForEmail } from "@/lib/messaging/consent";
import { personalMailboxViewer, canUseMailbox, resolveMailboxSmtp } from "@/lib/email/accounts";
import { appendSignature } from "@/lib/user/signature";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const CHANNELS = ["sms", "whatsapp", "telegram", "email"];

// Pure laxness mirror of the old cast — the live send path must accept exactly
// what it accepted before; the route's own coercions/400s do all the checking.
const sendSchema = z
  .object({
    customerKey: z.custom<string>().optional(),
    channel: z.unknown().optional(), // route coerces via String(b.channel ?? "") + CHANNELS allowlist
    body: z.unknown().optional(), // route coerces via String(b.body ?? "") and 400s when blank
    subject: z.custom<string>().optional(),
    to: z.custom<string>().optional(),
    mailboxId: z.unknown().optional(), // send email from this private mailbox (else shared); route coerces via Number(b.mailboxId)
  })
  .passthrough();

/** Resolve the customer this send is really going to, so the consent gate can't
 * be bypassed by omitting `customerKey` and typing the recipient directly.
 * For email the customer_key IS the (normalized) email; for sms/whatsapp we look
 * the phone up in customer_contact. Telegram chat ids aren't a customer address. */
async function resolveConsentKey(
  channel: MessageChannel,
  customerKey: string | null,
  to: string,
): Promise<string | null> {
  if (customerKey) return customerKey;
  const addr = to.trim();
  if (!addr) return null;
  if (channel === "email") return consentKeyForEmail(addr);
  // Phone: only gate on an UNAMBIGUOUS match (consentKeyForPhone returns null if
  // the suffix hits more than one contact) so a typed number can't wrongly block
  // — or, worse, silently target — the wrong customer's consent state.
  if (channel === "sms" || channel === "whatsapp") return consentKeyForPhone(addr);
  if (channel === "telegram") {
    // Telegram has no address book, but a chat id was linked to a customer on the
    // last message we exchanged — map it back so a do-not-contact chat can't be
    // messaged by omitting customerKey and typing the chat id directly.
    const { rows } = await getClient().query<{ customer_key: string }>(
      `SELECT customer_key FROM messages
         WHERE channel = 'telegram' AND customer_key IS NOT NULL AND (to_addr = $1 OR from_addr = $1)
         ORDER BY created_at DESC LIMIT 1`,
      [addr],
    );
    return rows[0]?.customer_key ?? null;
  }
  return null;
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, sendSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const channel = String(b.channel ?? "") as MessageChannel;
    const customerKey = b.customerKey?.trim() || null;
    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Message is required." }, { status: 400 });
    if (!CHANNELS.includes(channel)) return NextResponse.json({ error: "Unknown channel." }, { status: 400 });

    // §10/§23 — respect do-not-contact + consent before sending. Check BOTH the
    // thread's customer AND the actual typed recipient: a reply addressed to a
    // DIFFERENT `to` than the conversation's customerKey would otherwise be
    // gated only on the customer, bypassing the typed recipient's opt-out (#13).
    // Resolving with a null customerKey forces resolution from the typed address.
    const consentKeys = new Set<string>();
    if (customerKey) consentKeys.add(customerKey);
    const typedKey = await resolveConsentKey(channel, null, b.to?.trim() ?? "");
    if (typedKey) consentKeys.add(typedKey);
    for (const key of consentKeys) {
      const gate = await canContact(key, channel);
      if (!gate.ok && gate.reason) {
        return NextResponse.json({ error: contactReasonMessage(gate.reason) }, { status: 403 });
      }
    }

    // Append the sender's personal signature to outgoing email (HTML sig for an
    // HTML body, plain sig for a plain body). No-op for non-email channels. The
    // signed body is what we send AND store, so the timeline shows the real email.
    const outBody = appendSignature(body, channel, user);
    // Resolve the email subject once so the SAME value is sent and stored — the
    // thread was previously saved subject-less (only the body was persisted).
    const emailSubject = channel === "email" ? b.subject?.trim() || "Re: your message" : null;

    let to = b.to?.trim() ?? "";
    let mailboxId: number | null = null;
    // Each branch RESOLVES the send (recipient, transport) without calling it —
    // the provider call happens inside deliverOutbound, after the queued row is
    // durable (audit E8).
    let doSend: () => Promise<SendResult>;
    if (channel === "email") {
      to = to || customerKey || "";
      if (!to.includes("@")) return NextResponse.json({ error: "No email address for this customer." }, { status: 400 });
      const mid = Number(b.mailboxId);
      if (Number.isInteger(mid) && mid > 0) {
        // Send from the user's private mailbox — authorize + use its own SMTP.
        if (!(await canUseMailbox(personalMailboxViewer(user), mid))) {
          return NextResponse.json({ error: "You can't send from that mailbox." }, { status: 403 });
        }
        // A google mailbox resolves an XOAUTH2 token here; if its Google connection
        // was disconnected / lost the Gmail scope, surface that as a fixable 400
        // (e.g. "reconnect Gmail") rather than a generic 500.
        let smtp: Awaited<ReturnType<typeof resolveMailboxSmtp>>;
        try {
          smtp = await resolveMailboxSmtp(mid);
        } catch (e) {
          return NextResponse.json({ error: e instanceof Error ? e.message : "Mailbox unavailable." }, { status: 400 });
        }
        if (!smtp) return NextResponse.json({ error: "Mailbox not found." }, { status: 404 });
        mailboxId = mid;
        const resolvedSmtp = smtp;
        doSend = () => sendEmailVia(resolvedSmtp, to, emailSubject!, outBody);
      } else {
        doSend = () => sendEmail(to, emailSubject!, outBody);
      }
    } else if (channel === "sms" || channel === "whatsapp") {
      // Twilio hard-caps message bodies at 1600 chars — fail fast with a clear error.
      if (outBody.length > 1600) {
        return NextResponse.json({ error: "Message is too long for SMS/WhatsApp (1600 characters max)." }, { status: 400 });
      }
      if (!to && customerKey) {
        // WhatsApp prefers the profile's dedicated WhatsApp number, then the phone
        // (mirrors the Customer-360 send route).
        const { rows } = await getClient().query(
          channel === "whatsapp"
            ? `select coalesce(p.whatsapp, c.phone) as phone
                 from customer_contact c
                 left join customer_profile p on p.customer_key = c.customer_key
                where c.customer_key = $1`
            : "select phone from customer_contact where customer_key = $1",
          [customerKey],
        );
        to = (rows[0]?.phone as string) ?? "";
      }
      if (!to) return NextResponse.json({ error: "No phone number on file for this customer." }, { status: 400 });
      const resolvedTo = to;
      doSend = () => (channel === "sms" ? sendSms(resolvedTo, outBody) : sendWhatsApp(resolvedTo, outBody));
    } else {
      // Reply into the customer's own chat: the inbound webhook stores the
      // Telegram chat id in to_addr. Only fall back to the configured
      // broadcast channel when there's no per-customer chat on record.
      let chatId = to;
      if (!chatId && customerKey) {
        const { rows } = await getClient().query(
          "select to_addr from messages where customer_key = $1 and channel = 'telegram' and direction = 'in' order by created_at desc limit 1",
          [customerKey],
        );
        chatId = (rows[0]?.to_addr as string) ?? "";
      }
      const resolvedChatId = chatId;
      doSend = () => sendTelegram(outBody, resolvedChatId ? { chatId: resolvedChatId } : {});
      to = chatId || "telegram";
    }

    const result = await deliverOutbound(
      {
        customerKey,
        channel,
        direction: "out",
        toAddr: to,
        subject: emailSubject,
        body: outBody,
        userId: user.id,
        mailboxId,
      },
      doSend,
    );
    await audit({
      userId: user.id,
      action: "message.send",
      entity: "message",
      entityId: customerKey ?? to,
      detail: { channel, via: "inbox" },
    });

    if (!result.ok) return NextResponse.json({ error: result.error ?? "Send failed." }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[inbox/send] failed:" });
  }
}
