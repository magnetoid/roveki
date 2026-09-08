import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, createSession } from "@/lib/auth/auth";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { bumpSessionVersion, getUserById } from "@/lib/auth/users";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Sign out of every OTHER session (e.g. a lost device). Bumps the token version
 * to invalidate all existing cookies, then re-issues THIS session's cookie so the
 * person doing it stays signed in here. */
export async function POST() {
  try {
    const user = await requireUser({ allowPendingMfa: true }); // signing out is allowed even before enrolling
    await bumpSessionVersion(user.id);
    await audit({ userId: user.id, action: "user.logout_all", entity: "user", entityId: user.id });

    const res = NextResponse.json({ ok: true });
    const fresh = await getUserById(user.id);
    if (fresh) {
      res.cookies.set(SESSION_COOKIE, await createSession({ userId: fresh.id, role: fresh.role, sessionVersion: fresh.sessionVersion, mfaEnrolled: fresh.mfaEnabled }), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE,
      });
    }
    return res;
  } catch (err) {
    return handleApiError(err, { tag: "[api/account/logout-all] failed:" });
  }
}
