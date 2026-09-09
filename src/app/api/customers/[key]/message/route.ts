import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerContact, customerProfile } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { isTwilioConfigured } from "@/lib/settings";
import { sendSms, sendWhatsApp, sendEmail, isEmailConfigured, type MessageChannel } from "@/lib/messaging";
import { deliverOutbound } from "@/lib/messaging/deliver";
import { canContact, contactReasonMessage } from "@/lib/messaging/consent";
import { parseBody } from "@/lib/net/parse-body";
import { appendSignature } from "@/lib/user/signature";
import { getProjectPreferences } from "@/lib/crm/project-preferences";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CHANNELS: MessageChannel[] = ["sms", "whatsapp", "email"];

const sendMessageSchema = z
  .object({
    channel: z.unknown().optional(), // route coerces via (b.channel ?? "") + CHANNELS check
    body: z.unknown().optional(), // route coerces via String(b.body ?? "")
    subject: z.unknown().optional(), // route coerces via String(b.subject ?? "")
  })
  .passthrough();

// Send an SMS/WhatsApp/email to a customer, then persist it to the messages
// table (the durable record behind the timeline + unified inbox).
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, sendMessageSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const channel = (b.channel ?? "") as MessageChannel;
    if (!CHANNELS.includes(channel)) {
      return NextResponse.json({ error: "Pick a channel (sms, whatsapp or email)." }, { status: 400 });
    }
    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Message body is required." }, { status: 400 });

    // §10/§23 — respect do-not-contact + email consent before sending, exactly
    // like the inbox send route and the automation engine (single gate).
    const gate = await canContact(customerKey, channel);
    if (!gate.ok && gate.reason) {
      return NextResponse.json({ error: contactReasonMessage(gate.reason) }, { status: 403 });
    }

    if (channel === "email" ? !(await isEmailConfigured()) : !(await isTwilioConfigured())) {
      return NextResponse.json(
        {
          error:
            channel === "email"
              ? "Email isn't configured. Connect an SMTP mailbox or Resend in Settings → Connectors."
              : "Twilio isn't configured. Add it in Settings → Connectors.",
        },
        { status: 503 },
      );
    }

    const db = await getDb();
    const [contact] = await db
      .select({ phone: customerContact.phone })
      .from(customerContact)
      .where(eq(customerContact.customerKey, customerKey))
      .limit(1);
    const [profile] = await db
      .select({ whatsapp: customerProfile.whatsapp })
      .from(customerProfile)
      .where(eq(customerProfile.customerKey, customerKey))
      .limit(1);

    // Resolve the destination address for the channel.
    let to: string | null | undefined;
    if (channel === "email") to = customerKey; // customers are keyed by normalized email
    else if (channel === "whatsapp") to = profile?.whatsapp ?? contact?.phone;
    else to = contact?.phone;
    if (!to) {
      return NextResponse.json(
        { error: `No ${channel === "email" ? "email" : channel === "whatsapp" ? "WhatsApp/phone" : "phone"} on file.` },
        { status: 422 },
      );
    }
    // A contact keyed by a non-email value (manual/imported) must not trigger a
    // bogus email send — mirror the inbox route's guard.
    if (channel === "email" && !to.includes("@")) {
      return NextResponse.json({ error: "No valid email address on file for this contact." }, { status: 422 });
    }

    const prefs = await getProjectPreferences();
    const from = prefs.companyName.trim() || "Roveki CRM";
    const subject = channel === "email" ? String(b.subject ?? "").trim() || `A message from ${from}` : null;
    // Append the sender's signature to email (HTML/plain per body); no-op otherwise.
    const outBody = appendSignature(body, channel, user);
    // Twilio hard-caps message bodies at 1600 chars — fail fast with a clear error.
    if (channel !== "email" && outBody.length > 1600) {
      return NextResponse.json({ error: "Message is too long for SMS/WhatsApp (1600 characters max)." }, { status: 400 });
    }
    // Row-first delivery (audit E8): the queued record is durable before the
    // provider is called, so a crash mid-send can't lose the message from the
    // timeline; failures are visible in the inbox/timeline too.
    const result = await deliverOutbound(
      { customerKey, channel, direction: "out", toAddr: to, subject, body: outBody, userId: user.id },
      () =>
        channel === "email"
          ? sendEmail(to, subject ?? "", outBody)
          : channel === "whatsapp"
            ? sendWhatsApp(to, outBody)
            : sendSms(to, outBody),
    );

    await audit({
      userId: user.id,
      action: "message.send",
      entity: "customer",
      entityId: customerKey,
      detail: { channel, to, ok: result.ok },
    });

    if (!result.ok) return NextResponse.json({ error: result.error ?? "Send failed." }, { status: 502 });
    return NextResponse.json({ ok: true, id: result.id });
  } catch (err) {
    return handleApiError(err, { tag: "[message] send failed:", message: "send failed" });
  }
}
