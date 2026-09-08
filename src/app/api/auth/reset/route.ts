import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, MFA_COOKIE, MFA_CHALLENGE_MAX_AGE, createSession, createMfaChallenge } from "@/lib/auth/auth";
import { consumeResetToken } from "@/lib/auth/password-reset";
import { getUserById, setPasswordById, recordLogin } from "@/lib/auth/users";
import { getMfaPolicy } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const MIN_PASSWORD = 8;

const resetSchema = z
  .object({
    token: z.unknown().optional(), // route coerces via String(body.token ?? "")
    password: z.unknown().optional(), // route coerces via String(body.password ?? "")
  })
  .passthrough();

export async function POST(req: Request) {
  const parsed = await parseBody(req, resetSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const token = String(body.token ?? "");
  const password = String(body.password ?? "");
  const secure = process.env.NODE_ENV === "production";

  if (password.length < MIN_PASSWORD) {
    return NextResponse.json({ error: `Password must be at least ${MIN_PASSWORD} characters.` }, { status: 400 });
  }

  // Atomically consume the token (single-use, unexpired). Do this BEFORE any other
  // work so a bad/expired/replayed link fails fast and identically.
  const userId = await consumeResetToken(token);
  if (userId == null) {
    return NextResponse.json({ error: "This reset link is invalid or has expired. Request a new one." }, { status: 400 });
  }

  const user = await getUserById(userId);
  if (!user || !user.active) {
    return NextResponse.json({ error: "This account is no longer active." }, { status: 400 });
  }

  // Sets the new hash AND bumps sessionVersion — invalidating every other
  // outstanding session for this user (a reset is often a "I lost access" event).
  await setPasswordById(userId, password);
  await audit({ userId, action: "auth.password_reset", entity: "user", entityId: userId });

  // A password reset proves control of the email — it must NOT bypass the second
  // factor. Enrolled users get the same TOTP challenge the login flow issues; the
  // /login MFA step completes the session.
  const mfaPolicy = await getMfaPolicy();
  if (mfaPolicy !== "off" && user.mfaEnabled) {
    const res = NextResponse.json({ mfaRequired: true });
    res.cookies.set(MFA_COOKIE, await createMfaChallenge(userId), {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: MFA_CHALLENGE_MAX_AGE,
    });
    return res;
  }

  await recordLogin(userId);
  // Re-read to mint the session with the POST-bump sessionVersion, else the fresh
  // cookie would be immediately stale (its version < the user's current version).
  const fresh = await getUserById(userId);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(
    SESSION_COOKIE,
    await createSession({
      userId,
      role: user.role,
      sessionVersion: fresh?.sessionVersion ?? 0,
      mfaEnrolled: user.mfaEnabled,
    }),
    { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE },
  );
  return res;
}
