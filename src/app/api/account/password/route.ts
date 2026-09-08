import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MAX_AGE, createSession } from "@/lib/auth/auth";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { changeOwnPassword, getUserById } from "@/lib/auth/users";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const changePasswordSchema = z.object({
  current: z.string().optional(),
  next: z
    .string({ error: "New password must be at least 8 characters." })
    .min(8, "New password must be at least 8 characters."),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, changePasswordSchema);
    if (!parsed.ok) return parsed.response;
    const current = parsed.data.current ?? "";
    const next = parsed.data.next;

    const ok = await changeOwnPassword(user.id, current, next);
    if (!ok) {
      return NextResponse.json({ error: "Current password is incorrect." }, { status: 401 });
    }
    await audit({ userId: user.id, action: "user.password_change", entity: "user", entityId: user.id });

    // The change bumped sessionVersion, invalidating every session for this user
    // (so a stolen cookie elsewhere dies). Re-issue THIS session's cookie with the
    // fresh version so the person changing their password stays signed in here.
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
    return handleApiError(err);
  }
}
