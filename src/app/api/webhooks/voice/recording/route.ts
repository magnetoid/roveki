import { NextResponse } from "next/server";
import { attachRecording } from "@/lib/calls/calls";
import { emptyTwiml } from "@/lib/twilio/voice";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";
// Kicks off transcription against a second Twilio API — allow headroom.
export const maxDuration = 60;

/** Recording finished: store it and start transcription. */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  if (!(await authVoiceWebhook(req, params)).ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  const callId = Number(url.searchParams.get("call"));
  const recordingSid = form?.get("RecordingSid")?.toString();
  const recordingUrl = form?.get("RecordingUrl")?.toString();
  if (form && recordingSid && recordingUrl && Number.isInteger(callId) && callId > 0) {
    const dur = parseInt(form.get("RecordingDuration")?.toString() ?? "", 10);
    try {
      await attachRecording(callId, {
        recordingSid,
        recordingUrl,
        durationSec: Number.isFinite(dur) ? dur : null,
      });
    } catch (e) {
      // Transient failure: 500 so Twilio retries instead of the recording being
      // silently lost. attachRecording writes the same values on a replay — safe.
      console.error("[voice/recording] failed (will 500 for retry):", e);
      return NextResponse.json({ error: "transient failure — retry" }, { status: 500 });
    }
  }
  return new Response(emptyTwiml(), { headers: { "content-type": "text/xml" } });
}
