import { getCredentials, getVoiceSettings } from "@/lib/settings";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";

const xml = (body: string, status = 200) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, { status, headers: { "content-type": "text/xml" } });

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * TwiML App Voice URL for the browser softphone. When the SDK Device connects
 * with a `To` param, Twilio fetches this and we return TwiML that dials that
 * number from the store's caller ID. Signature-verified like the other voice
 * webhooks. (Recording + CRM call logging arrive with the browser dialpad.)
 */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  if (!(await authVoiceWebhook(req, params)).ok) {
    return xml("<Response><Reject/></Response>", 403);
  }
  // Master switch (Settings → Twilio): reject incoming calls when turned off.
  // Only inbound (a caller dialling the number) is blocked — the browser dialpad
  // makes outbound calls (Direction is outbound-*), which stay unaffected.
  if (params.Direction === "inbound" && !(await getVoiceSettings()).inboundCallsEnabled) {
    return xml("<Response><Reject reason='rejected'/></Response>");
  }
  const c = await getCredentials();
  const to = (params.To ?? "").trim();
  const callerId = c.twilioVoiceFrom || c.twilioSmsFrom || "";
  if (!to || !callerId) {
    return xml("<Response><Say>This softphone is not fully configured.</Say></Response>");
  }
  return xml(`<Response><Dial callerId="${esc(callerId)}"><Number>${esc(to)}</Number></Dial></Response>`);
}
