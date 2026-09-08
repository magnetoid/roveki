import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, createSession } from "@/lib/auth/auth";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getUserById } from "@/lib/auth/users";
import { enableMfa } from "@/lib/auth/mfa";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const enableSchema = z
  .object({
    code: z.unknown().optional(), // route coerces via String(b.code ?? "")
  })
  .passthrough();

/** Confirm the first code and switch MFA on. Returns recovery codes (once). */
export async function POST(req: Request) {
  try {
    const user = await requireUser({ allowPendingMfa: true }); // completing enrollment under a "required" policy
    const parsed = await parseBody(req, enableSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const codes = await enableMfa(user.id, String(b.code ?? "").trim());
    if (!codes) return NextResponse.json({ error: "That code didn't match. Check your authenticator and try again." }, { status: 400 });
    await audit({ userId: user.id, action: "user.mfa_enabled", entity: "user", entityId: user.id });
    // Re-issue THIS session's cookie with the enrolled claim on AND the bumped
    // sessionVersion (enableMfa invalidated all sessions) — so the enroller stays
    // signed in here while every other device is forced to re-login, and the edge
    // immediately stops redirecting them to enrollment. No re-login, no loop.
    const res = NextResponse.json({ ok: true, recoveryCodes: codes });
    const fresh = await getUserById(user.id);
    if (fresh) {
      res.cookies.set(SESSION_COOKIE, await createSession({ userId: fresh.id, role: fresh.role, sessionVersion: fresh.sessionVersion, mfaEnrolled: true }), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE,
      });
    }
    return res;
  } catch (err) {
    return handleApiError(err, { tag: "[api/account/mfa/enable] failed:" });
  }
}
