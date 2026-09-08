import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { requireUser, AuthError } from "@/lib/session";
import { getGoogleCalendarConfig, publicAppUrl } from "@/lib/settings";
import { buildAuthUrl, GMAIL_SCOPES } from "@/lib/gcal/client";

export const dynamic = "force-dynamic";

/** Begin the one-click "Connect Google" flow for the SHARED company inbox
 * (Settings → Connectors → Email inbox). Admin-only — this is an org-wide mailbox.
 * Reuses the shared Google OAuth app + callback, requesting the Gmail scope; the
 * `gcal_oauth_intent=gmail_shared` cookie tells the callback to store the refresh
 * token as the shared inbox (NOT the admin's personal Google connection). */
export async function GET() {
  const app = publicAppUrl();
  try {
    const user = await requireUser();
    if (user.role !== "admin") {
      return NextResponse.redirect(`${app}/settings/connectors?error=forbidden`);
    }
    const cfg = await getGoogleCalendarConfig();
    if (!cfg.configured || !cfg.clientId) {
      return NextResponse.redirect(`${app}/settings/connectors?error=not_configured`);
    }
    const state = randomBytes(16).toString("hex");
    const jar = await cookies();
    const cookieOpts = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
      maxAge: 600,
    };
    jar.set("gcal_oauth_state", state, cookieOpts);
    jar.set("gcal_oauth_intent", "gmail_shared", cookieOpts);
    const url = buildAuthUrl({
      clientId: cfg.clientId,
      redirectUri: `${app}/api/connectors/gcal/oauth/callback`,
      state,
      scope: GMAIL_SCOPES,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.redirect(`${app}/login`);
    console.error("[gmail-shared/oauth/start] failed:", err);
    return NextResponse.redirect(`${app}/settings/connectors?error=failed`);
  }
}
