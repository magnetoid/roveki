import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  MFA_COOKIE,
  MFA_CHALLENGE_MAX_AGE,
  createSession,
  createMfaChallenge,
} from "@/lib/auth/auth";
import { getUserByEmail, recordLogin } from "@/lib/auth/users";
import { getGoogleCalendarConfig, getMfaPolicy, publicAppUrl } from "@/lib/settings";
import { exchangeCode, fetchUserInfo } from "@/lib/gcal/client";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * "Sign in with Google" callback. Match-by-email against an existing, ACTIVE user
 * (admin-provisioned model — no self-serve accounts). Security: verify the state
 * (CSRF), exchange the code server-side, require Google to have VERIFIED the email,
 * and run the same MFA gate as password login (an MFA-enrolled user still completes
 * their authenticator step).
 */
export async function GET(req: Request) {
  const app = publicAppUrl();
  const fail = (reason: string) => NextResponse.redirect(`${app}/login?error=${reason}`);
  const ip =
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    null;
  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");

    const jar = await cookies();
    const saved = jar.get("google_login_state")?.value;
    jar.delete("google_login_state");
    if (!code || !state || !saved || state !== saved) return fail("google_state");

    const cfg = await getGoogleCalendarConfig();
    if (!cfg.clientId || !cfg.clientSecret) return fail("google_off");

    const tok = await exchangeCode({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri: `${app}/api/auth/google/callback`,
    });
    const info = await fetchUserInfo(tok.access_token);
    if (!info.email || !info.emailVerified) return fail("google_email");

    const user = await getUserByEmail(info.email);
    if (!user || !user.active) {
      await audit({ action: "auth.login_failed", entity: "user", detail: { email: info.email, reason: "google_no_account" }, ip });
      return fail("google_no_account");
    }

    const secure = process.env.NODE_ENV === "production";

    // Same MFA gate as the password flow — a short-lived challenge (no session)
    // until the TOTP step at /api/auth/mfa completes.
    const mfaPolicy = await getMfaPolicy();
    if (mfaPolicy !== "off" && user.mfaEnabled) {
      const res = NextResponse.redirect(`${app}/login?mfa=1`);
      res.cookies.set(MFA_COOKIE, await createMfaChallenge(user.id), {
        httpOnly: true,
        secure,
        sameSite: "lax",
        path: "/",
        maxAge: MFA_CHALLENGE_MAX_AGE,
      });
      return res;
    }

    await recordLogin(user.id);
    await audit({ userId: user.id, action: "auth.login", entity: "user", entityId: user.id, detail: { via: "google" }, ip });
    const res = NextResponse.redirect(`${app}/`);
    res.cookies.set(
      SESSION_COOKIE,
      await createSession({ userId: user.id, role: user.role, sessionVersion: user.sessionVersion, mfaEnrolled: user.mfaEnabled }),
      { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE },
    );
    return res;
  } catch (err) {
    console.error("[auth/google/callback] failed:", err);
    return fail("google_exchange");
  }
}
