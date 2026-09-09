import { NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { createUser, getUserByEmail, isRole, type Role } from "@/lib/auth/users";
import { createResetToken } from "@/lib/auth/password-reset";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { publicBaseUrl, getBranding } from "@/lib/settings";
import { escapeHtml } from "@/lib/html";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route's own checks/coercions validate.
const createSchema = z
  .object({
    email: z.unknown().optional(), // route coerces via `String(b.email ?? "")`
    password: z.unknown().optional(), // route coerces via `String(b.password ?? "")`
    name: z.custom<string>().optional(), // passed via `b.name?.trim() || null`
    role: z.custom<string>().optional(), // validated via `isRole(b.role)`
    invite: z.custom<boolean>().optional(), // route checks `b.invite === true`
  })
  .passthrough();

export async function POST(req: Request) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const email = String(b.email ?? "").trim();
    const invite = b.invite === true;
    // Invited users get an unguessable throwaway — they set their real password
    // via the emailed link, so the admin never knows their credentials.
    const password = invite ? randomBytes(24).toString("base64url") : String(b.password ?? "");
    const role = b.role && isRole(b.role) ? (b.role as Role) : "sales";

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    }
    if (invite && !(await isEmailConfigured())) {
      return NextResponse.json({ error: "Email sending isn't configured — set a password instead." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }
    if (await getUserByEmail(email)) {
      return NextResponse.json({ error: "A user with that email already exists." }, { status: 409 });
    }

    const user = await createUser({ email, password, name: b.name?.trim() || null, role });
    await audit({
      userId: admin.id,
      action: "user.create",
      entity: "user",
      entityId: user.id,
      detail: { email, role, invited: invite },
    });

    // The account already exists at this point, so an email failure must not
    // surface as a 500 (a retry would 409) — report it and point at the
    // per-user "Email reset link" action instead. sendEmail returns { ok:false }
    // rather than throwing, so the send result is checked, not caught.
    let warning: string | undefined;
    if (invite) {
      const FALLBACK = "User created, but the invite email couldn't be sent — open Edit and use “Email reset link”.";
      try {
        const raw = await createResetToken(user.id, null);
        const base = (await publicBaseUrl()) || new URL(req.url).origin;
        const link = `${base.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(raw)}`;
        const brand = (await getBranding()).brandName || "Roveki CRM";
        const r = await sendEmail(
          user.email,
          `You've been invited to ${brand}`,
          `<p>You've been given a ${escapeHtml(brand)} account (${escapeHtml(user.email)}).</p>` +
            `<p><a href="${link}">Set your password</a> to get started — the link expires in 1 hour. ` +
            `If it expires, use “Forgot password” on the sign-in page to get a fresh one.</p>`,
        );
        if (!r.ok) {
          console.error("[users] invite email failed:", r.error);
          warning = FALLBACK;
        }
      } catch (err) {
        console.error("[users] invite link generation failed:", err);
        warning = FALLBACK;
      }
    }

    return NextResponse.json({ ok: true, id: user.id, ...(warning ? { warning } : {}) });
  } catch (err) {
    return handleApiError(err, { tag: "[users] create failed:" });
  }
}
