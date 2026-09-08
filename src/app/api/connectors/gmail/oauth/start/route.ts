import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { requireUser, AuthError } from "@/lib/session";
import { getGoogleCalendarConfig, publicAppUrl } from "@/lib/settings";
import { buildAuthUrl, GMAIL_SCOPES } from "@/lib/gcal/client";

export const dynamic = "force-dynamic";

/** Begin the one-click "Connect Gmail" flow for the signed-in user. Reuses the
 * shared Google OAuth app + callback as the calendar connect, but requests the
 * Gmail (IMAP/SMTP) scope; the `gcal_oauth_intent` cookie tells the callback to
 * provision the XOAUTH2 mailbox and land back on the Mail tab. */
export async function GET() {
  const app = publicAppUrl();
  try {
    await requireUser();
    const cfg = await getGoogleCalendarConfig();
    if (!cfg.configured || !cfg.clientId) {
      return NextResponse.redirect(`${app}/settings/email?error=not_configured`);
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
    jar.set("gcal_oauth_intent", "gmail", cookieOpts);
    const url = buildAuthUrl({
      clientId: cfg.clientId,
      redirectUri: `${app}/api/connectors/gcal/oauth/callback`,
      state,
      scope: GMAIL_SCOPES,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.redirect(`${app}/login`);
    console.error("[gmail/oauth/start] failed:", err);
    return NextResponse.redirect(`${app}/settings/email?error=failed`);
  }
}
