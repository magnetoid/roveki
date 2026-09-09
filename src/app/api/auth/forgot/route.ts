import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserByEmail } from "@/lib/auth/users";
import { createResetToken } from "@/lib/auth/password-reset";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { publicBaseUrl, getBranding } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { rateLimit } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Laxness-mirroring only: the 400 on malformed JSON is uniform (independent of
// whether any account exists), so the no-enumeration property is unchanged.
const forgotSchema = z
  .object({
    email: z.unknown().optional(), // route coerces via String(body.email ?? "")
  })
  .passthrough();

// Generic response — identical whether or not an account exists, so this endpoint
// can't be used to enumerate which emails are registered.
const GENERIC = { ok: true, message: "If an account exists for that email, we've sent a reset link." };

function clientIp(req: Request): string | null {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

export async function POST(req: Request) {
  const parsed = await parseBody(req, forgotSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const email = String(body.email ?? "").trim();
  const ip = clientIp(req);

  // Rate limit: bound both a single host flooding and repeated targeting of one
  // inbox (email-bombing a victim). 429 here is not enumeration — it's your own
  // request rate.
  if (ip) {
    const perIp = await rateLimit(`pwreset:ip:${ip}`, 20, 600);
    if (!perIp.ok) return NextResponse.json({ error: "Too many requests. Please wait a few minutes." }, { status: 429 });
  }
  if (email) {
    const perAcct = await rateLimit(`pwreset:acct:${email.toLowerCase()}`, 5, 900);
    if (!perAcct.ok) return NextResponse.json(GENERIC);
  }

  // Everything below is best-effort and must not change the response shape/timing
  // path in a way that leaks account existence.
  try {
    if (email && (await isEmailConfigured())) {
      const user = await getUserByEmail(email);
      if (user && user.active) {
        const raw = await createResetToken(user.id, ip);
        const base = (await publicBaseUrl()) || new URL(req.url).origin;
        const link = `${base.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(raw)}`;
        const brand = (await getBranding()).brandName || "Roveki CRM";
        const html =
          `<p>We received a request to reset the password for your ${escapeHtml(brand)} account.</p>` +
          `<p><a href="${link}">Set a new password</a> — this link expires in 1 hour and can be used once.</p>` +
          `<p>If you didn't request this, you can safely ignore this email; your password won't change.</p>`;
        await sendEmail(user.email, `Reset your ${brand} password`, html);
        await audit({ userId: user.id, action: "auth.password_reset_requested", entity: "user", entityId: user.id, ip });
      }
    }
  } catch (err) {
    // Never surface an internal error to the caller (would hint the email exists).
    console.error("[auth/forgot] failed:", err);
  }
  return NextResponse.json(GENERIC);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}
