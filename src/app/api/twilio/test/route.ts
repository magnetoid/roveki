import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { sendSms, sendWhatsApp, validateTwilio } from "@/lib/messaging";
import { placeTestCall } from "@/lib/twilio/voice";
import { normalizePhoneE164 } from "@/lib/validate";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

const TEST_MESSAGE = "✅ Test message from your CRM — Twilio messaging is working.";

// Pure laxness mirror of the old cast — the route String-coerces both fields.
const testSchema = z
  .object({
    action: z.unknown().optional(), // route coerces via `String(b.action ?? "")`
    to: z.unknown().optional(), // route coerces via `String(b.to ?? "")`
  })
  .passthrough();

/** Admin-only Twilio self-tests from Settings → Twilio: verify the connection,
 * send a real test SMS/WhatsApp, or place a test voice call. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, testSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const action = String(b.action ?? "");

    if (action === "connection") {
      return NextResponse.json(await validateTwilio());
    }

    if (action === "sms" || action === "whatsapp") {
      const to = normalizePhoneE164(String(b.to ?? ""));
      if (!to) return NextResponse.json({ ok: false, error: "Enter a phone number in international format (+44…)." }, { status: 400 });
      const r = action === "sms" ? await sendSms(to, TEST_MESSAGE) : await sendWhatsApp(to, TEST_MESSAGE);
      await audit({ userId: user.id, action: "twilio.test", entity: "twilio", entityId: action, detail: { to } });
      return NextResponse.json(r.ok ? { ok: true, id: r.id } : { ok: false, error: r.error }, { status: r.ok ? 200 : 502 });
    }

    if (action === "call") {
      const to = normalizePhoneE164(String(b.to ?? ""));
      if (!to) return NextResponse.json({ ok: false, error: "Enter your phone number in international format (+44…)." }, { status: 400 });
      const r = await placeTestCall(to);
      await audit({ userId: user.id, action: "twilio.test", entity: "twilio", entityId: "call", detail: { to } });
      return NextResponse.json({ ok: true, callSid: r.callSid });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
