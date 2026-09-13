/**
 * Auth for Twilio VOICE webhooks. The routes have always accepted a URL secret
 * (`?key=`). This adds real Twilio request-signature verification, gated by the
 * Settings → Twilio "Verify Twilio signatures" toggle:
 *
 *   - OFF (default): URL secret OR a valid X-Twilio-Signature — mirrors the SMS
 *     webhooks; fully backwards-compatible.
 *   - ON (hardened): a valid signature is REQUIRED; the URL secret alone won't
 *     authorize. Conversation-Intelligence callbacks (JSON bodies) aren't signed
 *     the classic way, so those pass `keyFallback` to stay on the URL secret.
 */
import { getCredentials, getVoiceSettings, publicAppUrl } from "@/lib/settings";
import { validateTwilioSignature } from "@/lib/messaging";
import { secretsMatch } from "@/lib/auth/auth";

/**
 * Reconstruct the exact URL Twilio signed. Twilio computes the signature over the
 * webhook URL as we configured it — always built from `publicAppUrl()` — so we
 * validate against that origin, NOT `req.url`, whose host behind a proxy can be the
 * internal deployment URL rather than the public one we handed to Twilio.
 */
export function signedUrl(req: Request): string {
  const u = new URL(req.url);
  const base = (publicAppUrl() || u.origin).replace(/\/$/, "");
  return `${base}${u.pathname}${u.search}`;
}

export interface VoiceAuth {
  ok: boolean;
  keyOk: boolean;
  sigOk: boolean;
}

/**
 * Authenticate a Twilio voice webhook request. `params` must be the POST body
 * fields (for classic form-encoded webhooks) — they're part of the signed
 * payload. For JSON callbacks that aren't form-signed, pass `keyFallback: true`
 * so the URL secret still authorizes them even when hardening is on.
 */
export async function authVoiceWebhook(
  req: Request,
  params: Record<string, string>,
  opts: { keyFallback?: boolean } = {},
): Promise<VoiceAuth> {
  const c = await getCredentials();
  const key = new URL(req.url).searchParams.get("key");
  const keyOk = secretsMatch(key, c.inboundWebhookSecret);
  const sig = req.headers.get("x-twilio-signature");
  const sigOk =
    !!sig && !!c.twilioAuthToken && validateTwilioSignature(signedUrl(req), params, sig, c.twilioAuthToken);
  const { verifySignature } = await getVoiceSettings();
  if (verifySignature && !opts.keyFallback) {
    return { ok: sigOk, keyOk, sigOk };
  }
  return { ok: keyOk || sigOk, keyOk, sigOk };
}
