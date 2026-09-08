/** Cloudflare Turnstile server-side verification for the staff login form.
 *
 * Graceful-off (charter): when the connector isn't configured (needs BOTH the
 * site and secret keys) verification is skipped, so login behaves exactly as it
 * did before Turnstile was enabled. When it IS configured the check fails closed
 * — a missing/invalid token, or an unreachable Cloudflare, blocks the sign-in
 * rather than silently waving it through. */
import { getTurnstileConfig } from "@/lib/settings";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileResult {
  ok: boolean;
  /** true when Turnstile isn't configured — the check was a no-op. */
  skipped?: boolean;
  message?: string;
  errorCodes?: string[];
}

interface SiteverifyResponse {
  success: boolean;
  "error-codes"?: string[];
}

async function siteverify(secret: string, token: string, ip: string | null): Promise<SiteverifyResponse> {
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (ip) form.set("remoteip", ip);
  const res = await fetch(SITEVERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Turnstile siteverify HTTP ${res.status}`);
  return (await res.json()) as SiteverifyResponse;
}

/** Verify a login challenge token. Passes through (skipped) when Turnstile isn't
 * set up; fails closed when it is configured but the token is missing/invalid or
 * Cloudflare can't be reached. */
export async function verifyTurnstile(token: string | null | undefined, ip: string | null): Promise<TurnstileResult> {
  const cfg = await getTurnstileConfig();
  if (!cfg.configured || !cfg.secretKey) return { ok: true, skipped: true };
  const t = (token ?? "").trim();
  if (!t) return { ok: false, message: "Please complete the bot check and try again." };
  try {
    const data = await siteverify(cfg.secretKey, t, ip);
    if (data.success) return { ok: true };
    return { ok: false, message: "Bot check failed — please try again.", errorCodes: data["error-codes"] ?? [] };
  } catch {
    // Network/timeout talking to Cloudflare — do not let a configured captcha
    // fail open. Ask the user to retry.
    return { ok: false, message: "Could not reach the bot-check service — please try again." };
  }
}

/** Connector live-test: probe the saved secret key with a throwaway token.
 * Cloudflare rejects a bad secret with `invalid-input-secret`; any other outcome
 * (e.g. `invalid-input-response` for our dummy token) means the secret itself was
 * accepted. */
export async function checkTurnstileSecret(): Promise<{ ok: boolean; error?: string }> {
  const cfg = await getTurnstileConfig();
  if (!cfg.secretKey) return { ok: false, error: "Turnstile secret key is not set." };
  try {
    const data = await siteverify(cfg.secretKey, "dummy-token-for-key-check", null);
    const codes = data["error-codes"] ?? [];
    if (codes.includes("invalid-input-secret") || codes.includes("missing-input-secret")) {
      return { ok: false, error: "Secret key is invalid." };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Verification failed." };
  }
}
