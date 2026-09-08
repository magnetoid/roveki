import { NextResponse } from "next/server";
import { completeTranscript } from "@/lib/calls/calls";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Conversation Intelligence webhook: a transcript finished processing.
 * Payload shape is matched defensively (JSON or form; transcript_sid /
 * TranscriptSid). The poll fallback in the calls list covers misses. */
export async function POST(req: Request) {
  const raw = await req.text();
  // CI callbacks are JSON, not classic form-signed — authorize on the URL secret
  // (keyFallback), accepting a valid signature too when the body is form-encoded.
  const params: Record<string, string> = {};
  if ((req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) {
    new URLSearchParams(raw).forEach((v, k) => (params[k] = v));
  }
  if (!(await authVoiceWebhook(req, params, { keyFallback: true })).ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }

  let sid: string | null = null;
  try {
    const json = JSON.parse(raw) as Record<string, unknown>;
    sid =
      (typeof json.transcript_sid === "string" && json.transcript_sid) ||
      (typeof json.TranscriptSid === "string" && json.TranscriptSid) ||
      null;
  } catch {
    const form = new URLSearchParams(raw);
    sid = form.get("transcript_sid") ?? form.get("TranscriptSid");
  }

  if (sid?.startsWith("GT")) {
    try {
      await completeTranscript(sid);
    } catch (e) {
      console.error("[voice/transcript] failed:", e);
    }
  }
  return NextResponse.json({ received: true });
}
