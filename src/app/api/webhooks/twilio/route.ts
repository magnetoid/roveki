import { NextResponse } from "next/server";
import { getClient } from "@/db";
import { getCredentials, getVoiceSettings } from "@/lib/settings";
import { validateTwilioSignature } from "@/lib/messaging";
import { signedUrl } from "@/lib/twilio/webhook-auth";
import { storeInbound, applyInboundConsentIfEnabled } from "@/lib/messaging/inbound";
import { secretsMatch } from "@/lib/auth/auth";

export const dynamic = "force-dynamic";

// Empty TwiML = "received, send no auto-reply".
function twiml(): Response {
  return new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "content-type": "text/xml" },
  });
}

export async function POST(req: Request) {
  const c = await getCredentials();
  const form = await req.formData().catch(() => null);
  // A parse failure must NOT return 200 — Twilio would mark the delivery
  // successful and never retry, silently dropping the inbound message.
  if (!form) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = String(v);

  // Auth: URL secret OR a valid Twilio signature.
  const key = new URL(req.url).searchParams.get("key");
  const sig = req.headers.get("x-twilio-signature");
  const keyOk = secretsMatch(key, c.inboundWebhookSecret);
  // Validate the signature against the URL Twilio actually signed (built from
  // publicAppUrl()), NOT req.url — behind a proxy req.url's host can be the internal
  // deployment URL, which would make the signature never match and silently
  // disable this second factor. Mirrors the voice webhooks (webhook-auth.ts).
  const sigOk = !!sig && !!c.twilioAuthToken && validateTwilioSignature(signedUrl(req), params, sig, c.twilioAuthToken);
  if (!keyOk && !sigOk) return NextResponse.json({ error: "unauthorized" }, { status: 403 });

  const rawFrom = params.From ?? "";
  const rawTo = params.To ?? "";
  const rawBody = params.Body ?? "";
  let body = rawBody;
  const sid = params.MessageSid || null;
  const isWhatsApp = rawFrom.startsWith("whatsapp:");

  // Master switch (Settings → Twilio): when incoming SMS is turned off, ack the
  // webhook (empty TwiML, so Twilio won't retry) but drop it — nothing enters the
  // CRM. Scoped to SMS; WhatsApp is a separate channel and stays on.
  // EXCEPT consent keywords: a STOP/START must still be honored even with SMS
  // ingestion off — dropping an opt-out is a compliance failure, and Twilio won't
  // retry after our 200 ack. applyInboundConsentIfEnabled itself no-ops unless the
  // opt-out-keyword setting is on and the number resolves to a contact.
  if (!isWhatsApp && !(await getVoiceSettings()).inboundSmsEnabled) {
    await applyInboundConsentIfEnabled({
      channel: "sms",
      from: rawFrom.replace(/^whatsapp:/, ""),
      body: rawBody,
      consentText: rawBody,
    });
    return twiml();
  }

  // Dedup: Twilio retries webhooks (timeouts, 5xx) — a MessageSid we already
  // stored must not create a duplicate inbound row.
  if (sid) {
    const { rows } = await getClient().query(
      "select 1 from messages where external_id = $1 and direction = 'in' limit 1",
      [sid],
    );
    if (rows.length) return twiml();
  }

  // MMS media → append the URLs to the message body.
  const numMedia = parseInt(params.NumMedia ?? "0", 10) || 0;
  if (numMedia > 0) {
    const urls: string[] = [];
    for (let i = 0; i < numMedia; i++) {
      const u = params[`MediaUrl${i}`];
      if (u) urls.push(u);
    }
    if (urls.length) body = (body ? `${body}\n` : "") + `[media] ${urls.join(" ")}`;
  }

  if (body || rawFrom) {
    await storeInbound({
      channel: isWhatsApp ? "whatsapp" : "sms",
      from: rawFrom.replace(/^whatsapp:/, ""),
      to: rawTo.replace(/^whatsapp:/, ""),
      body,
      // Consent keywords (STOP/START) must classify on the untouched text —
      // the [media] suffix would defeat the exact-keyword match.
      consentText: rawBody,
      externalId: sid,
    });
  }
  return twiml();
}
