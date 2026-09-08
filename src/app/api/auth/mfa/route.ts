import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, MFA_COOKIE, createSession, verifyMfaChallenge } from "@/lib/auth/auth";
import { getUserById, recordLogin } from "@/lib/auth/users";
import { verifyMfaCode, consumeRecoveryCode } from "@/lib/auth/mfa";
import { parseBody } from "@/lib/net/parse-body";
import { rateLimit, rateLimitReset } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const mfaSchema = z
  .object({
    code: z.unknown().optional(), // route coerces via String(b.code ?? "")
  })
  .passthrough();

/** Login step 2: verify the TOTP (or a recovery code) against the challenge. */
export async function POST(req: Request) {
  const challenge = (await cookies()).get(MFA_COOKIE)?.value;
  const userId = await verifyMfaChallenge(challenge);
  if (!userId) {
    return NextResponse.json({ error: "Your verification window expired — please sign in again." }, { status: 401 });
  }
  // Bound brute-force against the 6-digit code, but keep it forgiving enough for
  // TOTP typos / clock skew and the recovery-code path (they share this endpoint).
  // Windowed to the 5-minute challenge lifetime so a fumbling user is never locked
  // out longer than the challenge itself lives. Global across instances with Redis.
  const rl = await rateLimit(`mfa:${userId}`, 10, 300);
  if (!rl.ok) {
    return NextResponse.json({ error: "Too many attempts — please sign in again." }, { status: 429 });
  }

  const parsed = await parseBody(req, mfaSchema);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  const code = String(b.code ?? "").trim();

  const user = await getUserById(userId);
  if (!user || !user.active || !user.mfaEnabled) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const ok = (await verifyMfaCode(userId, code)) || (await consumeRecoveryCode(userId, code));
  if (!ok) {
    await audit({ userId, action: "auth.mfa_failed", entity: "user", entityId: userId });
    return NextResponse.json({ error: "Invalid code. Try again, or use one of your recovery codes." }, { status: 401 });
  }

  await rateLimitReset(`mfa:${userId}`);
  await recordLogin(userId);
  await audit({ userId, action: "auth.login", entity: "user", entityId: userId, detail: { mfa: true } });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSession({ userId: user.id, role: user.role, sessionVersion: user.sessionVersion, mfaEnrolled: true }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  res.cookies.delete(MFA_COOKIE);
  return res;
}
