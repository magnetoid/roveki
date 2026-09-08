import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, createSession } from "@/lib/auth/auth";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { verifyMfaCode, consumeRecoveryCode, disableMfa } from "@/lib/auth/mfa";
import { getMfaPolicy } from "@/lib/settings";
import { rateLimit } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const disableSchema = z
  .object({
    code: z.unknown().optional(), // route coerces via String(b.code ?? "")
  })
  .passthrough();

/** Turn MFA off — requires a current code (or a recovery code) so a hijacked
 * open session can't quietly remove the second factor. Blocked when the
 * workspace policy requires two-factor for everyone. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if ((await getMfaPolicy()) === "required") {
      return NextResponse.json({ error: "Two-factor is required for this workspace and can't be turned off." }, { status: 403 });
    }
    if (!user.mfaEnabled) return NextResponse.json({ ok: true });
    // Bound guessing — without this the current-code requirement below (the whole
    // point of this route) is just a formality against a hijacked session: the
    // 6-digit space is walkable at HTTP speed. Mirrors the login-side limiter.
    const rl = await rateLimit(`mfa-disable:${user.id}`, 10, 300);
    if (!rl.ok) {
      return NextResponse.json({ error: "Too many attempts — try again in a few minutes." }, { status: 429 });
    }
    const parsed = await parseBody(req, disableSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const code = String(b.code ?? "").trim();
    const ok = (await verifyMfaCode(user.id, code)) || (await consumeRecoveryCode(user.id, code));
    if (!ok) return NextResponse.json({ error: "Enter a current code (or a recovery code) to turn off two-factor." }, { status: 400 });
    await disableMfa(user.id);
    await audit({ userId: user.id, action: "user.mfa_disabled", entity: "user", entityId: user.id });
    // Keep the enrolled claim in the cookie accurate (policy is non-required here,
    // so the edge won't act on it — this just avoids a stale claim).
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, await createSession({ userId: user.id, role: user.role, sessionVersion: user.sessionVersion, mfaEnrolled: false }), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });
    return res;
  } catch (err) {
    return handleApiError(err, { tag: "[api/account/mfa/disable] failed:" });
  }
}
