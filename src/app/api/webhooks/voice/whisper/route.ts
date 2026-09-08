import { NextResponse } from "next/server";
import { getVoiceSettings } from "@/lib/settings";
import { whisperTwiml } from "@/lib/twilio/voice";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";

/** Played to the CLIENT before the bridge connects — the recording notice
 * (text configurable in Settings → Twilio). */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  if (!(await authVoiceWebhook(req, params)).ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  return new Response(whisperTwiml((await getVoiceSettings()).recordingNotice), {
    headers: { "content-type": "text/xml" },
  });
}
