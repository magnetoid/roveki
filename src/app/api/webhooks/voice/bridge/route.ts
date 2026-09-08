import { NextResponse } from "next/server";
import { getCredentials, publicAppUrl, getVoiceSettings } from "@/lib/settings";
import { getCallById } from "@/lib/calls/calls";
import { bridgeTwiml, emptyTwiml } from "@/lib/twilio/voice";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";

const xml = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/xml" } });

/** Twilio fetches this when the OPERATOR answers: returns the TwiML that dials
 * the client with dual-channel recording. Public; gated by the webhook secret. */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  if (!(await authVoiceWebhook(req, params)).ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  const c = await getCredentials();
  const secret = c.inboundWebhookSecret;
  const callId = Number(url.searchParams.get("call"));
  const call = Number.isInteger(callId) && callId > 0 ? await getCallById(callId) : null;
  if (!call || !call.fromNumber) return xml(emptyTwiml());

  const app = publicAppUrl();
  const q = secret ? `key=${encodeURIComponent(secret)}&call=${call.id}` : `call=${call.id}`;
  return xml(
    bridgeTwiml({
      clientNumber: call.clientNumber,
      callerId: call.fromNumber,
      recordingCallbackUrl: `${app}/api/webhooks/voice/recording?${q}`,
      whisperUrl: `${app}/api/webhooks/voice/whisper?${q}`,
      childStatusUrl: `${app}/api/webhooks/voice/status?${q}&leg=child`,
      record: (await getVoiceSettings()).recording,
    }),
  );
}
