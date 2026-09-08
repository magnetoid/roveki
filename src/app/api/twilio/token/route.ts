import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { getCredentials } from "@/lib/settings";
import { guardPlugin } from "@/lib/plugins";
import { mintVoiceToken } from "@/lib/twilio/access-token";

export const dynamic = "force-dynamic";

/**
 * Mint a short-lived Twilio Voice access token for the current user's browser
 * softphone. Graceful-off: 400 until the API Key + TwiML App are configured.
 */
export async function POST() {
  try {
    // Match every other calls endpoint's role boundary (crm is deliberately
    // excluded — it must not mint a Voice token / place outbound calls).
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const c = await getCredentials();
    if (!c.twilioAccountSid || !c.twilioApiKeySid || !c.twilioApiKeySecret || !c.twilioTwimlAppSid) {
      return NextResponse.json({ error: "Browser softphone isn't configured yet." }, { status: 400 });
    }
    const identity = `user-${user.id}`;
    const token = mintVoiceToken({
      accountSid: c.twilioAccountSid,
      apiKeySid: c.twilioApiKeySid,
      apiKeySecret: c.twilioApiKeySecret,
      twimlAppSid: c.twilioTwimlAppSid,
      identity,
      ttlSeconds: 3600,
    });
    return NextResponse.json({ token, identity });
  } catch (err) {
    return handleApiError(err, { tag: "[twilio/token] failed:" });
  }
}
