import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { startMfaSetup, verifyMfaCode, consumeRecoveryCode } from "@/lib/auth/mfa";
import { getMfaPolicy } from "@/lib/settings";
import { otpauthUri } from "@/lib/auth/totp";
import { rateLimit } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Only read on RE-enrollment (mfaEnabled) — first-time setup posts no body.
const setupSchema = z
  .object({
    code: z.unknown().optional(), // route coerces via String(b.code ?? "")
  })
  .passthrough();

/** Begin MFA enrollment — returns the new secret + otpauth URI (MFA stays off
 * until a code is confirmed at /enable). Overwrites any half-finished setup.
 *
 * RE-ENROLLING an account that already has MFA on requires a current code, for
 * the same reason /disable does: startMfaSetup() sets mfaEnabled=false, wipes the
 * recovery codes and installs a fresh secret, so an unguarded call is a strictly
 * wider path to "second factor removed" than /disable itself — a hijacked session
 * could re-bind 2FA to the attacker's device and lock the owner out. First-time
 * enrollment (no MFA yet) needs no code: it is how a "required" policy is met. */
export async function POST(req: Request) {
  try {
    const user = await requireUser({ allowPendingMfa: true });
    if ((await getMfaPolicy()) === "off") {
      return NextResponse.json({ error: "Two-factor authentication is turned off for this workspace." }, { status: 403 });
    }
    if (user.mfaEnabled) {
      // Bound guessing against the 6-digit code — without this the check below
      // would just be a fresh unlimited oracle. Mirrors the login-side limiter.
      const rl = await rateLimit(`mfa-setup:${user.id}`, 10, 300);
      if (!rl.ok) {
        return NextResponse.json({ error: "Too many attempts — try again in a few minutes." }, { status: 429 });
      }
      const parsed = await parseBody(req, setupSchema);
      if (!parsed.ok) return parsed.response;
      const b = parsed.data;
      const code = String(b.code ?? "").trim();
      const ok = (await verifyMfaCode(user.id, code)) || (await consumeRecoveryCode(user.id, code));
      if (!ok) {
        return NextResponse.json(
          { error: "Enter a current code (or a recovery code) to set two-factor up again." },
          { status: 400 },
        );
      }
      await audit({ userId: user.id, action: "user.mfa_reenroll_started", entity: "user", entityId: user.id });
    }
    const secret = await startMfaSetup(user.id);
    return NextResponse.json({ secret, uri: otpauthUri(secret, user.email) });
  } catch (err) {
    return handleApiError(err, { tag: "[api/account/mfa/setup] failed:" });
  }
}
