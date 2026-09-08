import { NextResponse } from "next/server";
import { applyCallStatus } from "@/lib/calls/calls";
import { emptyTwiml } from "@/lib/twilio/voice";
import { authVoiceWebhook } from "@/lib/twilio/webhook-auth";

export const dynamic = "force-dynamic";

/** Call progress events for both legs (?leg=parent|child). */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  if (form) for (const [k, v] of form.entries()) params[k] = String(v);
  if (!(await authVoiceWebhook(req, params)).ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  const callId = Number(url.searchParams.get("call"));
  const leg = url.searchParams.get("leg") === "child" ? "child" : "parent";
  if (form && Number.isInteger(callId) && callId > 0) {
    try {
      await applyCallStatus(callId, leg, {
        CallStatus: form.get("CallStatus")?.toString(),
        CallDuration: form.get("CallDuration")?.toString(),
      });
    } catch (e) {
      // Transient failure: 500 so Twilio retries / surfaces it in its debugger
      // instead of the call status being silently lost. applyCallStatus no-ops
      // on unknown calls and never leaves a terminal status, so retries are safe.
      console.error("[voice/status] failed (will 500 for retry):", e);
      return NextResponse.json({ error: "transient failure — retry" }, { status: 500 });
    }
  }
  return new Response(emptyTwiml(), { headers: { "content-type": "text/xml" } });
}
