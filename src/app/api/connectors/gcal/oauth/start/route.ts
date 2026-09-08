import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { requireUser, AuthError } from "@/lib/session";
import { getGoogleCalendarConfig, publicAppUrl } from "@/lib/settings";
import { buildAuthUrl } from "@/lib/gcal/client";

export const dynamic = "force-dynamic";

/** Begin the Google Calendar connect flow for the signed-in user. */
export async function GET() {
  const app = publicAppUrl();
  try {
    await requireUser();
    const cfg = await getGoogleCalendarConfig();
    if (!cfg.configured || !cfg.clientId) {
      return NextResponse.redirect(`${app}/settings/calendar?error=not_configured`);
    }
    const state = randomBytes(16).toString("hex");
    const jar = await cookies();
    jar.set("gcal_oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    // Clear any stale Gmail intent so a calendar connect never provisions a mailbox.
    jar.delete("gcal_oauth_intent");
    const url = buildAuthUrl({
      clientId: cfg.clientId,
      redirectUri: `${app}/api/connectors/gcal/oauth/callback`,
      state,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.redirect(`${app}/login`);
    console.error("[gcal/oauth/start] failed:", err);
    return NextResponse.redirect(`${app}/settings/calendar?error=failed`);
  }
}
