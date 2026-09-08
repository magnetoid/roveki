import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { getGoogleCalendarConfig, publicAppUrl } from "@/lib/settings";
import { buildLoginAuthUrl } from "@/lib/gcal/client";

export const dynamic = "force-dynamic";

/**
 * Begin "Sign in with Google". Public (under /api/auth/*). Only works once the
 * workspace Google OAuth app is verified working — otherwise back to /login. The
 * redirect URI uses the project domain (publicAppUrl), which must be registered
 * on the OAuth client (shown in Super Admin → Google).
 */
export async function GET() {
  const app = publicAppUrl();
  const cfg = await getGoogleCalendarConfig();
  if (!cfg.verified || !cfg.clientId) {
    return NextResponse.redirect(`${app}/login?error=google_off`);
  }
  const state = randomUUID();
  const jar = await cookies();
  jar.set("google_login_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  const url = buildLoginAuthUrl({
    clientId: cfg.clientId,
    redirectUri: `${app}/api/auth/google/callback`,
    state,
  });
  return NextResponse.redirect(url);
}
