import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, MFA_COOKIE, MFA_CHALLENGE_MAX_AGE, createSession, createMfaChallenge } from "@/lib/auth/auth";
import { verifyLogin, recordLogin } from "@/lib/auth/users";
import { getMfaPolicy } from "@/lib/settings";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { parseBody } from "@/lib/net/parse-body";
import { rateLimit, rateLimitReset, rateLimitExceeded } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Laxness-mirroring only: the 400 on malformed JSON is uniform (independent of
// credentials), so no enumeration signal is added and valid requests are
// byte-identical to before.
const loginSchema = z
  .object({
    email: z.unknown().optional(), // route coerces via String(body.email ?? "")
    password: z.unknown().optional(), // route coerces via String(body.password ?? "")
    turnstileToken: z.custom<string>().optional(), // verifyTurnstile handles bad values
  })
  .passthrough();

export async function POST(req: Request) {
  const parsed = await parseBody(req, loginSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const email = String(body.email ?? "");
  const password = String(body.password ?? "");
  // Trust the proxy's real-client-IP header — the edge in front of the app sets x-real-ip and controls
  // x-forwarded-for, whereas the left-most XFF value is caller-supplied and forgeable.
  // Fall back to XFF only for local dev where x-real-ip is absent.
  const ip =
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    null;
  const secure = process.env.NODE_ENV === "production";
  const emailKey = email.trim().toLowerCase();

  // Per-IP spray guard runs first and cheaply bounds a flood from a single host.
  // It counts every request, but the IP is now the platform-trusted value so it
  // can't be rotated by spoofing XFF. Global across instances when Redis is
  // configured, per-instance otherwise; high enough not to trip a busy office NAT.
  const ipRl = ip ? await rateLimit(`login:ip:${ip}`, 100, 600) : { ok: true };
  if (!ipRl.ok) {
    await audit({ action: "auth.login_failed", entity: "user", detail: { email, reason: "rate_limited" }, ip });
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }

  // Bot check — a configured Turnstile blocks automated credential-stuffing
  // before any password is verified. No-op (skipped) when Turnstile isn't set up.
  const captcha = await verifyTurnstile(body.turnstileToken, ip);
  if (!captcha.ok) {
    await audit({ action: "auth.login_failed", entity: "user", detail: { email, reason: "captcha" }, ip });
    return NextResponse.json({ error: captcha.message ?? "Bot check failed — please try again." }, { status: 400 });
  }

  // Per-account lockout is charged ONLY for real, captcha-passed password failures
  // (below) — so a bot that can't clear the captcha, or never knows the password,
  // can't lock a victim out by flooding. Here we only READ the counter (no
  // increment): reject if this account has already failed too many times this
  // window. A correct password never trips it and always clears it.
  if (emailKey && (await rateLimitExceeded(`login:acct:${emailKey}`, 8))) {
    await audit({ action: "auth.login_failed", entity: "user", detail: { email, reason: "rate_limited" }, ip });
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }

  const user = await verifyLogin(email, password);
  if (!user) {
    // Count this failed attempt toward the per-account lockout (fixed 10-min window).
    if (emailKey) await rateLimit(`login:acct:${emailKey}`, 8, 600);
    await audit({ action: "auth.login_failed", entity: "user", detail: { email }, ip });
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
  // Correct credentials — clear the per-account attempt counter.
  if (emailKey) await rateLimitReset(`login:acct:${emailKey}`);

  // MFA gate: passing the password only earns a short-lived challenge cookie — no
  // session (no access) until the TOTP step completes at /api/auth/mfa. Skipped
  // entirely when the workspace policy is "off" (even for enrolled users).
  const mfaPolicy = await getMfaPolicy();
  if (mfaPolicy !== "off" && user.mfaEnabled) {
    // Report WHY the second step appeared so the login card can explain itself
    // (ADR 0011) without /login reading the policy at render time — doing that
    // would disclose the workspace's 2FA posture to any anonymous visitor. It
    // is safe to say here: the password has already verified.
    const res = NextResponse.json({
      mfaRequired: true,
      mfaReason: mfaPolicy === "required" ? "policy" : "account",
    });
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
  await audit({ userId: user.id, action: "auth.login", entity: "user", entityId: user.id, ip });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSession({ userId: user.id, role: user.role, sessionVersion: user.sessionVersion, mfaEnrolled: user.mfaEnabled }), {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}
