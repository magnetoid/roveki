import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { verifyMfaCode, regenerateRecoveryCodes } from "@/lib/auth/mfa";
import { rateLimit } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const recoverySchema = z
  .object({
    code: z.unknown().optional(), // route coerces via String(b.code ?? "")
  })
  .passthrough();

/** Regenerate recovery codes (invalidates the old set) — gated on a current
 * TOTP code so only the real second-factor holder can rotate them. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!user.mfaEnabled) return NextResponse.json({ error: "Two-factor isn't enabled." }, { status: 400 });
    // Bound guessing: the code requirement below is the only thing standing between a
    // hijacked session and a fresh recovery-code set (persistent re-entry even after
    // the owner rotates their password). Unbounded, that requirement is a formality —
    // verifyTotp accepts a ±1-step window, so the 6-digit space is walkable at HTTP
    // speed. Mirrors the login-side limiter.
    const rl = await rateLimit(`mfa-recovery:${user.id}`, 10, 300);
    if (!rl.ok) {
      return NextResponse.json({ error: "Too many attempts — try again in a few minutes." }, { status: 429 });
    }
    const parsed = await parseBody(req, recoverySchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!(await verifyMfaCode(user.id, String(b.code ?? "").trim()))) {
      return NextResponse.json({ error: "Enter a current code to regenerate recovery codes." }, { status: 400 });
    }
    const codes = await regenerateRecoveryCodes(user.id);
    await audit({ userId: user.id, action: "user.mfa_recovery_regenerated", entity: "user", entityId: user.id });
    return NextResponse.json({ ok: true, recoveryCodes: codes });
  } catch (err) {
    return handleApiError(err, { tag: "[api/account/mfa/recovery] failed:" });
  }
}
