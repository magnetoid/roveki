/**
 * Outbound client messaging channels (§10). All graceful-off: a send to an
 * unconfigured channel returns { ok:false } rather than throwing. Twilio reaches
 * a specific customer (SMS/WhatsApp via their stored phone); Telegram broadcasts
 * to a configured channel.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import { getCredentials, getSmtpConfig, getResendConfig, isResendConfigured, isSmtpConfigured, isTelegramConfigured, isSimulationMode, publicAppUrl, getSharedGoogleMailbox, type SmtpConfig } from "@/lib/settings";
import { sharedGoogleAccessToken } from "@/lib/email/shared-google";
import { fetchWithRetry } from "@/lib/http";
import { htmlToText, looksLikeHtml } from "@/lib/html";
import { normalizePhoneE164 } from "@/lib/validate";
import type { ValidationResult } from "@/lib/connections/types";

export type MessageChannel = "sms" | "whatsapp" | "telegram" | "email";

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
}

/** Result returned in simulation mode — a fake success that logs like a real send
 * (externalId "simulated") but never touches a provider. */
const SIMULATED: SendResult = { ok: true, id: "simulated" };

/** Email is sent via SMTP (e.g. company Gmail) when configured, else Resend.
 * Either one makes email usable. Both are DB-configurable in Settings →
 * Connectors (Resend also honours RESEND_API_KEY/NOTIFY_FROM env as fallback). */
export async function isEmailConfigured(): Promise<boolean> {
  if (await isResendConfigured()) return true;
  if (await getSharedGoogleMailbox()) return true;
  return isSmtpConfigured();
}

/** SMTP transport parameters — the shared org mailbox (getSmtpConfig, which
 * returns SmtpConfig) or a user's private mailbox (accounts.resolveMailboxSmtp,
 * a superset) both satisfy this. Aliased to SmtpConfig so the shape can't drift. */
export type SmtpSendConfig = SmtpConfig;

/** Optional per-send email extras. `headers` carries RFC 8058 one-click
 * unsubscribe (List-Unsubscribe / List-Unsubscribe-Post) on campaign sends. */
export interface EmailSendOpts {
  headers?: Record<string, string>;
}

/** Send via a specific SMTP config (nodemailer). */
async function smtpSendWith(cfg: SmtpSendConfig & { accessToken?: string }, to: string, subject: string, body: string, opts?: EmailSendOpts): Promise<SendResult> {
  try {
    const transport = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      // A google mailbox authenticates via XOAUTH2 (fresh access token), not a password.
      auth: cfg.accessToken ? { type: "OAuth2", user: cfg.user, accessToken: cfg.accessToken } : { user: cfg.user, pass: cfg.password },
    });
    const isHtml = looksLikeHtml(body);
    const info = await transport.sendMail({
      from: cfg.from,
      to,
      subject,
      ...(isHtml ? { html: body, text: htmlToText(body) } : { text: body }),
      ...(opts?.headers ? { headers: opts.headers } : {}),
    });
    return { ok: true, id: info.messageId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "SMTP send failed" };
  }
}

/** Send via the shared org SMTP mailbox. Prefers a one-click Google (XOAUTH2)
 * connection when present (smtp.gmail.com, no stored password); else the manual
 * SMTP config from the credentials blob. */
async function smtpSend(to: string, subject: string, body: string, opts?: EmailSendOpts): Promise<SendResult> {
  const google = await sharedGoogleAccessToken().catch(() => null);
  if (google) {
    return smtpSendWith(
      { host: "smtp.gmail.com", port: 465, user: google.email, password: "", secure: true, from: google.email, accessToken: google.accessToken },
      to,
      subject,
      body,
      opts,
    );
  }
  const cfg = await getSmtpConfig();
  if (!cfg) return { ok: false, error: "SMTP isn't configured." };
  return smtpSendWith(cfg, to, subject, body, opts);
}

/** Send from an explicit mailbox's SMTP (a user's private "My Email"). */
export async function sendEmailVia(cfg: SmtpSendConfig & { accessToken?: string }, to: string, subject: string, body: string, opts?: EmailSendOpts): Promise<SendResult> {
  if (await isSimulationMode()) return SIMULATED;
  return smtpSendWith(cfg, to, subject, body, opts);
}

/** Send via the Resend HTTP API (DB-configured connector; env fallback). */
async function resendSend(to: string, subject: string, body: string, opts?: EmailSendOpts): Promise<SendResult> {
  const cfg = await getResendConfig();
  if (!cfg) return { ok: false, error: "Resend isn't configured." };
  try {
    // Rich-text (composer/templates) bodies arrive as HTML — send them as HTML
    // with a plain-text fallback. Plain callers (task digests) send text only.
    const isHtml = looksLikeHtml(body);
    const payload = {
      ...(isHtml
        ? { from: cfg.from, to: [to], subject, html: body, text: htmlToText(body) }
        : { from: cfg.from, to: [to], subject, text: body }),
      ...(opts?.headers ? { headers: opts.headers } : {}),
    };
    const res = await fetchWithRetry(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          "content-type": "application/json",
          // fetchWithRetry retries timeouts/429/5xx — without this, a send that
          // actually landed but timed out would go to the customer TWICE.
          // Resend dedupes on the key, making the retries safe.
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(payload),
      },
      { retries: 2, baseDelayMs: 800, timeoutMs: 20_000 },
    );
    const data = (await res.json().catch(() => ({}))) as { id?: string; name?: string; message?: string };
    // 409 concurrent_idempotent_requests = our earlier (timed-out) attempt is
    // still processing — the email IS being sent; reporting failure here would
    // push the user to re-send and duplicate it.
    if (res.status === 409 && data.name === "concurrent_idempotent_requests") {
      return { ok: true, id: "idempotent-in-flight" };
    }
    if (!res.ok) return { ok: false, error: data.message ?? `Resend error ${res.status}` };
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "send failed" };
  }
}

export async function sendEmail(to: string, subject: string, body: string, opts?: EmailSendOpts): Promise<SendResult> {
  if (await isSimulationMode()) return SIMULATED;
  // Prefer SMTP (the company mailbox, e.g. Gmail) so replies come from the real
  // address; fall back to Resend when SMTP isn't set.
  // smtpSend itself prefers a one-click Google connection over the password config.
  if ((await isSmtpConfigured()) || (await getSharedGoogleMailbox())) return smtpSend(to, subject, body, opts);
  if (await isResendConfigured()) return resendSend(to, subject, body, opts);
  return { ok: false, error: "Email isn't configured — connect a Gmail/SMTP mailbox or Resend in Settings → Connectors." };
}

function basicAuth(sid: string, token: string): string {
  return "Basic " + Buffer.from(`${sid}:${token}`).toString("base64");
}

async function twilioSend(
  to: string,
  body: string,
  kind: "sms" | "whatsapp",
  mediaUrl?: string[],
): Promise<SendResult> {
  if (await isSimulationMode()) return SIMULATED;
  const c = await getCredentials();
  const { twilioAccountSid: sid, twilioAuthToken: token } = c;
  if (!sid || !token) return { ok: false, error: "Twilio is not configured." };
  if (c.twilioEnabled === false) return { ok: false, error: "Twilio is turned off in Connectors." };

  // Twilio requires E.164 — normalize (UK-local "07…" → "+447…") so numbers
  // synced raw from Woo billing or typed locally still send. Reject clearly
  // when the value can't be a phone number at all.
  const normalized = normalizePhoneE164(to.replace(/^whatsapp:/, ""));
  if (!normalized) return { ok: false, error: `"${to}" isn't a valid phone number — use international format (+44…).` };
  const toAddr = kind === "whatsapp" ? `whatsapp:${normalized}` : normalized;
  const form = new URLSearchParams({ To: toAddr, Body: body });

  // Prefer a Messaging Service (number pool / better deliverability) for SMS when set; else a From number.
  if (c.twilioMessagingServiceSid && kind === "sms") {
    form.set("MessagingServiceSid", c.twilioMessagingServiceSid);
  } else {
    const from = kind === "whatsapp" ? c.twilioWhatsappFrom : c.twilioSmsFrom;
    if (!from) return { ok: false, error: `Twilio ${kind} sender number is not set.` };
    form.set("From", kind === "whatsapp" && !from.startsWith("whatsapp:") ? `whatsapp:${from}` : from);
  }

  // Ask Twilio to report delivery status to our webhook (updates the stored message).
  const base = publicAppUrl();
  if (base && c.inboundWebhookSecret) {
    form.set("StatusCallback", `${base}/api/webhooks/twilio/status?key=${encodeURIComponent(c.inboundWebhookSecret)}`);
  }
  if (mediaUrl) for (const u of mediaUrl.slice(0, 10)) form.append("MediaUrl", u);

  try {
    const res = await fetchWithRetry(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: basicAuth(sid, token),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      },
      // No retries: creating a Twilio message is NOT idempotent (Twilio has no
      // idempotency key for the Messages API), so retrying a network timeout /
      // 5xx risks sending the customer a duplicate. A transient failure surfaces
      // to the caller to retry deliberately instead.
      { retries: 0, timeoutMs: 20_000 },
    );
    const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
    if (!res.ok) return { ok: false, error: data.message ?? `Twilio error ${res.status}` };
    return { ok: true, id: data.sid };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "send failed" };
  }
}

export async function sendSms(to: string, body: string, mediaUrl?: string[]): Promise<SendResult> {
  return twilioSend(to, body, "sms", mediaUrl);
}
export async function sendWhatsApp(to: string, body: string, mediaUrl?: string[]): Promise<SendResult> {
  return twilioSend(to, body, "whatsapp", mediaUrl);
}

/** Validate a Twilio webhook's X-Twilio-Signature (HMAC-SHA1 of URL + sorted params). */
export function validateTwilioSignature(
  url: string,
  params: Record<string, string>,
  signature: string,
  authToken: string,
): boolean {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  const expected = createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Broadcast to the configured Telegram channel (or an explicit chatId). */
export async function sendTelegram(text: string, opts: { chatId?: string } = {}): Promise<SendResult> {
  if (await isSimulationMode()) return SIMULATED;
  const c = await getCredentials();
  if (!c.telegramBotToken) return { ok: false, error: "Telegram is not configured." };
  const chatId = opts.chatId ?? c.telegramChatId;
  if (!chatId) return { ok: false, error: "Telegram channel/chat id is not set." };

  try {
    const res = await fetchWithRetry(
      `https://api.telegram.org/bot${c.telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Bodies here are plain text — sending with parse_mode:"HTML" makes
        // Telegram reject any message containing <, > or &. Send without a parse
        // mode so those characters transmit literally. link_preview_options is
        // the current (Bot API 7.0+) replacement for disable_web_page_preview.
        body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
      },
      // No retries: the Telegram Bot API has no idempotency key, so retrying a
      // lost response would double-post the broadcast/notification (mirrors Twilio).
      { retries: 0, timeoutMs: 20_000 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!res.ok || !data.ok) return { ok: false, error: data.description ?? `Telegram error ${res.status}` };
    return { ok: true, id: String(data.result?.message_id ?? "") };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "send failed" };
  }
}

/** Send to a customer over the chosen channel. `to` is their phone (sms/whatsapp). */
export async function sendToCustomer(channel: MessageChannel, to: string, body: string): Promise<SendResult> {
  // Downgrade a rich (HTML) body for these plain-text channels — this boundary is
  // where that contract belongs, so every caller gets it.
  //
  // Both senders author bodies in the rich-text editor for EVERY channel (only the
  // email SUBJECT is channel-gated): the automation step editor, whose UI even
  // promises "Non-email channels send plain text", and the campaign composer, where
  // switching an email campaign to SMS keeps the HTML body. Nothing converted, so
  // the customer received a literal `<p>Hi Sarah…</p>` — and was billed for the
  // extra segments. htmlToText returns non-HTML input untouched, so this is inert
  // for callers already passing plain text.
  const text = htmlToText(body);
  if (channel === "sms") return sendSms(to, text);
  if (channel === "whatsapp") return sendWhatsApp(to, text);
  return sendTelegram(text); // telegram = broadcast to the configured channel
}

// --- Validators for the Connections panel (read-only auth checks) ---
export async function validateTwilio(): Promise<ValidationResult> {
  const start = performance.now();
  const c = await getCredentials();
  const { twilioAccountSid: sid, twilioAuthToken: token } = c;
  // Validation only needs the account credentials — a sender number is only required to send.
  if (!sid || !token)
    return { ok: false, latencyMs: 0, message: "Add your Account SID and Auth Token." };
  try {
    const res = await fetchWithRetry(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}.json`,
      { method: "GET", headers: { Authorization: basicAuth(sid, token) } },
      { retries: 1, baseDelayMs: 500, timeoutMs: 15_000 },
    );
    if (!res.ok) {
      const d = await res.text().catch(() => "");
      return { ok: false, latencyMs: Math.round(performance.now() - start), message: `Twilio ${res.status}: ${d.slice(0, 120)}` };
    }
    return { ok: true, latencyMs: Math.round(performance.now() - start), message: "Connected." };
  } catch (err) {
    return { ok: false, latencyMs: Math.round(performance.now() - start), message: err instanceof Error ? err.message : String(err) };
  }
}

export async function validateResend(): Promise<ValidationResult> {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  const cfg = await getResendConfig();
  if (!cfg) return { ok: false, latencyMs: 0, message: "Add your Resend API key and a From address." };
  // A From we can't parse would make every send fail — catch it at Test time.
  const fromDomain = cfg.from.match(/@([^\s>]+)/)?.[1]?.toLowerCase();
  if (!fromDomain) {
    return { ok: false, latencyMs: 0, message: 'From must be an email address — "crm@yourdomain.com" or "Name <crm@yourdomain.com>".' };
  }
  try {
    const res = await fetchWithRetry(
      "https://api.resend.com/domains",
      { method: "GET", headers: { authorization: `Bearer ${cfg.apiKey}` } },
      { retries: 1, baseDelayMs: 500, timeoutMs: 15_000 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      data?: { name?: string; status?: string }[];
      name?: string;
      message?: string;
    };
    // Least-privilege "Sending access" keys can't list domains (401
    // restricted_api_key) but send fine — that's a PASS, not a failure.
    if (res.status === 401 && data.name === "restricted_api_key") {
      return { ok: true, latencyMs: ms(), message: "API key valid (sending-only key — domain check skipped)." };
    }
    if (!res.ok) return { ok: false, latencyMs: ms(), message: data.message ?? `Resend ${res.status}` };
    const domains = data.data ?? [];
    const verified = domains.filter((d) => d.status === "verified").length;
    // The From address must use a verified domain or every send is rejected —
    // report that as a FAILING connection so the widget light tells the truth.
    const fromOk = domains.some((d) => d.status === "verified" && d.name?.toLowerCase() === fromDomain);
    if (!fromOk) {
      return {
        ok: false,
        latencyMs: ms(),
        message: `Key valid, but the From domain (${fromDomain}) isn't verified in Resend — verify it under resend.com/domains, then re-test.`,
      };
    }
    return { ok: true, latencyMs: ms(), message: `Connected — ${verified} verified domain${verified === 1 ? "" : "s"}.` };
  } catch (err) {
    return { ok: false, latencyMs: ms(), message: err instanceof Error ? err.message : String(err) };
  }
}

export async function validateTelegram(): Promise<ValidationResult> {
  const start = performance.now();
  const c = await getCredentials();
  if (!(await isTelegramConfigured()))
    return { ok: false, latencyMs: 0, message: "Telegram is not configured." };
  try {
    const res = await fetchWithRetry(
      `https://api.telegram.org/bot${c.telegramBotToken}/getMe`,
      { method: "GET" },
      { retries: 1, baseDelayMs: 500, timeoutMs: 15_000 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string };
    };
    if (!res.ok || !data.ok)
      return { ok: false, latencyMs: Math.round(performance.now() - start), message: data.description ?? `Telegram ${res.status}` };
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Connected as @${data.result?.username ?? "bot"}.`,
    };
  } catch (err) {
    return { ok: false, latencyMs: Math.round(performance.now() - start), message: err instanceof Error ? err.message : String(err) };
  }
}
