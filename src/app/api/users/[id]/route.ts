import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import {
  updateUser,
  setPasswordById,
  getUserById,
  getUserByEmail,
  bumpSessionVersion,
  revokeMcpKey,
  isRole,
  type Role,
} from "@/lib/auth/users";
import { disableMfa } from "@/lib/auth/mfa";
import { createResetToken } from "@/lib/auth/password-reset";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { publicBaseUrl, getBranding } from "@/lib/settings";
import { escapeHtml } from "@/lib/html";
import { looksEmail } from "@/lib/validate";
import { rateLimit } from "@/lib/redis";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Postgres unique_violation — the emailNormalized index racing two writers. */
function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";
}

const patchUserSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  role: z.string().optional(),
  active: z.boolean().optional(),
  newPassword: z.string().optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = await parseBody(req, patchUserSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const target = await getUserById(id);
    if (!target) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Guard against the admin locking themselves out.
    if (id === admin.id && (b.active === false || (b.role && b.role !== "admin"))) {
      return NextResponse.json(
        { error: "You can't deactivate or demote your own admin account." },
        { status: 400 },
      );
    }
    // A self password-set here would bump sessionVersion and drop the acting
    // admin's own cookie mid-request (this route can't re-issue it). Route them
    // to Account settings, which re-issues the session — mirrors the MFA guard.
    if (b.newPassword !== undefined && id === admin.id) {
      return NextResponse.json({ error: "Change your own password from Account settings." }, { status: 400 });
    }

    // Validate EVERYTHING before mutating anything, so an invalid field can never
    // leave a half-applied change (e.g. password reset + a rejected email).
    if (b.newPassword !== undefined && b.newPassword.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }

    const fields: { name?: string | null; email?: string; role?: Role; active?: boolean } = {};
    if (b.name !== undefined) fields.name = b.name.trim() || null;
    // Only carry a role change when it ACTUALLY differs — updateUser bumps
    // sessionVersion on any role write, so echoing the unchanged role (the modal
    // always sends it) would sign the user out on every trivial save.
    if (b.role !== undefined && isRole(b.role) && b.role !== target.role) fields.role = b.role as Role;
    if (b.active !== undefined && b.active !== target.active) fields.active = b.active;

    let previousEmail: string | null = null;
    if (b.email !== undefined) {
      const email = b.email.trim();
      // Reject anything that isn't a plausible single address — `looksEmail` also
      // excludes whitespace/CR-LF, so this can't be smuggled into an SMTP header.
      if (!looksEmail(email)) {
        return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
      }
      if (email !== target.email) {
        const taken = await getUserByEmail(email);
        if (taken && taken.id !== id) {
          return NextResponse.json({ error: "Another user already has that email." }, { status: 409 });
        }
        fields.email = email;
        previousEmail = target.email;
      }
    }

    // Mutations only after all validation has passed.
    if (b.newPassword !== undefined) {
      await setPasswordById(id, b.newPassword);
      await audit({ userId: admin.id, action: "user.password_reset", entity: "user", entityId: id });
    }

    if (Object.keys(fields).length > 0) {
      let updated;
      try {
        updated = await updateUser(id, fields);
      } catch (err) {
        // The uniqueness check above is a TOCTOU — a concurrent writer can claim
        // the address between it and this write. Surface the real 409, not a 500.
        if (isUniqueViolation(err)) {
          return NextResponse.json({ error: "Another user already has that email." }, { status: 409 });
        }
        throw err;
      }
      if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });
      await audit({ userId: admin.id, action: "user.update", entity: "user", entityId: id, detail: fields });
      // Courtesy heads-up to the OLD address when the sign-in email changes, so a
      // hijack can't silently re-point the account. Best-effort — sendEmail
      // returns { ok:false } rather than throwing, so log a real failure.
      if (previousEmail && (await isEmailConfigured())) {
        const brand = (await getBranding()).brandName || "Roveki CRM";
        const r = await sendEmail(
          previousEmail,
          `Your ${brand} sign-in email was changed`,
          `<p>An administrator changed the sign-in email on your ${escapeHtml(brand)} account from ` +
            `<strong>${escapeHtml(previousEmail)}</strong> to <strong>${escapeHtml(fields.email ?? "")}</strong>.</p>` +
            `<p>If this wasn't expected, contact your administrator.</p>`,
        );
        if (!r.ok) console.error("[users] email-change notice failed:", r.error);
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[users] update failed:" });
  }
}

const actionSchema = z.object({
  action: z.enum(["resetMfa", "revokeSessions", "revokeMcpKey", "sendResetLink"]),
});

/** Admin account-security actions on a user. Separate from PATCH (field edits)
 * because each is an audited one-shot operation, not a value to persist. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = await parseBody(req, actionSchema);
    if (!parsed.ok) return parsed.response;
    const { action } = parsed.data;

    const target = await getUserById(id);
    if (!target) return NextResponse.json({ error: "not found" }, { status: 404 });

    switch (action) {
      case "resetMfa": {
        // Self-reset must go through Account settings (requires a current code) —
        // otherwise a hijacked admin session could quietly drop its own 2FA.
        if (id === admin.id) {
          return NextResponse.json(
            { error: "Reset your own two-factor from Account settings." },
            { status: 400 },
          );
        }
        if (!target.mfaEnabled) return NextResponse.json({ ok: true });
        await disableMfa(id);
        await bumpSessionVersion(id);
        await audit({ userId: admin.id, action: "user.mfa_reset", entity: "user", entityId: id });
        // Best-effort notice — sendEmail returns { ok:false } rather than throwing.
        if (await isEmailConfigured()) {
          const brand = (await getBranding()).brandName || "Roveki CRM";
          const r = await sendEmail(
            target.email,
            `Two-factor was reset on your ${brand} account`,
            `<p>An administrator reset two-factor authentication on your ${escapeHtml(brand)} account. ` +
              `You can sign in with your password and re-enrol from Account settings.</p>` +
              `<p>If this wasn't expected, contact your administrator immediately.</p>`,
          );
          if (!r.ok) console.error("[users] mfa-reset notice failed:", r.error);
        }
        return NextResponse.json({ ok: true });
      }

      case "revokeSessions": {
        if (id === admin.id) {
          return NextResponse.json(
            { error: "Sign yourself out everywhere from Account settings." },
            { status: 400 },
          );
        }
        await bumpSessionVersion(id);
        await audit({ userId: admin.id, action: "user.sessions_revoked", entity: "user", entityId: id });
        return NextResponse.json({ ok: true });
      }

      case "revokeMcpKey": {
        await revokeMcpKey(id);
        await audit({ userId: admin.id, action: "user.mcp_key_revoked", entity: "user", entityId: id });
        return NextResponse.json({ ok: true });
      }

      case "sendResetLink": {
        if (!(await isEmailConfigured())) {
          return NextResponse.json({ error: "Email sending isn't configured." }, { status: 400 });
        }
        if (!target.active) {
          return NextResponse.json({ error: "This account is deactivated." }, { status: 400 });
        }
        // Same per-account bound as the public forgot-password endpoint, so an
        // admin slip can't email-bomb a mailbox either.
        const rl = await rateLimit(`pwreset:acct:${target.email.toLowerCase()}`, 5, 900);
        if (!rl.ok) {
          return NextResponse.json({ error: "Too many reset links for this account — try again later." }, { status: 429 });
        }
        const raw = await createResetToken(target.id, null);
        const base = (await publicBaseUrl()) || new URL(req.url).origin;
        const link = `${base.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(raw)}`;
        const brand = (await getBranding()).brandName || "Roveki CRM";
        const r = await sendEmail(
          target.email,
          `Set a new ${brand} password`,
          `<p>An administrator sent you a link to set a new password for your ${escapeHtml(brand)} account.</p>` +
            `<p><a href="${link}">Set a new password</a> — this link expires in 1 hour and can be used once.</p>` +
            `<p>If you weren't expecting this, you can safely ignore it; your password won't change.</p>`,
        );
        // sendEmail never throws — report a real delivery failure instead of a
        // false success (the token stays valid; they can retry or use Forgot).
        if (!r.ok) {
          return NextResponse.json({ error: r.error ?? "Couldn't send the reset email." }, { status: 502 });
        }
        await audit({ userId: admin.id, action: "user.password_reset_link_sent", entity: "user", entityId: id });
        return NextResponse.json({ ok: true });
      }
    }
  } catch (err) {
    return handleApiError(err, { tag: "[users] action failed:" });
  }
}
