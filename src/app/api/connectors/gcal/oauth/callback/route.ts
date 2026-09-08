import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireUser, AuthError } from "@/lib/session";
import { getGoogleCalendarConfig, publicAppUrl, setGoogleOAuthVerifiedAt } from "@/lib/settings";
import { exchangeCode, fetchEmail, GMAIL_SCOPE } from "@/lib/gcal/client";
import { upsertGcalAccount } from "@/lib/gcal/accounts";
import { createGoogleMailbox } from "@/lib/email/accounts";
import { setSharedGoogleMailbox } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** OAuth redirect target (shared by the Calendar/Tasks connect and the one-click
 * "Connect Gmail" flow): exchange the code for tokens and store the connection.
 * The `gcal_oauth_intent` cookie (set to "gmail" by the Gmail flow) decides whether
 * we also provision an XOAUTH2 mailbox and which tab to land on. */
export async function GET(req: Request) {
  const app = publicAppUrl();
  let tab = "calendar"; // success/error landing tab — flipped to "email"/"connectors" per intent
  const fail = (reason: string) => NextResponse.redirect(`${app}/settings/${tab}?error=${reason}`);
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");

    const jar = await cookies();
    const saved = jar.get("gcal_oauth_state")?.value;
    const intent = jar.get("gcal_oauth_intent")?.value;
    jar.delete("gcal_oauth_state");
    jar.delete("gcal_oauth_intent");
    if (intent === "gmail") tab = "email";
    if (intent === "gmail_shared") tab = "connectors";
    if (!code || !state || !saved || state !== saved) return fail("state");

    const cfg = await getGoogleCalendarConfig();
    if (!cfg.clientId || !cfg.clientSecret) return fail("not_configured");

    const tok = await exchangeCode({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri: `${app}/api/connectors/gcal/oauth/callback`,
    });
    // Without a refresh token we can't sync/poll later — force a full re-consent.
    if (!tok.refresh_token) return fail("no_refresh");

    const email = await fetchEmail(tok.access_token);

    // SHARED-inbox connect: admin-only, and stored in the org credentials blob —
    // NOT in the per-user gcal_accounts row. Handle it before upsertGcalAccount so
    // connecting info@ never overwrites this admin's personal Google (calendar)
    // connection.
    if (intent === "gmail_shared") {
      if (user.role !== "admin") return fail("forbidden");
      if (!(tok.scope ?? "").split(/\s+/).includes(GMAIL_SCOPE)) return fail("no_gmail_scope");
      if (!email) return fail("no_email");
      await setSharedGoogleMailbox(email, tok.refresh_token);
      await setGoogleOAuthVerifiedAt(new Date().toISOString());
      await audit({ userId: user.id, action: "connector.gmail_shared.connect", entity: "connector", entityId: user.id, detail: { email } });
      return NextResponse.redirect(`${app}/settings/connectors?connected=imap`);
    }

    await upsertGcalAccount({
      userId: user.id,
      googleEmail: email,
      refreshToken: tok.refresh_token,
      accessToken: tok.access_token,
      expiresInSec: tok.expires_in,
      scopes: tok.scope ?? null,
    });
    // A successful connect proves the OAuth app works — mark it verified so the
    // Connect button (gated on `verified`) stays available for everyone.
    await setGoogleOAuthVerifiedAt(new Date().toISOString());
    await audit({ userId: user.id, action: "gcal.connect", entity: "gcal", entityId: user.id, detail: { email, intent: intent ?? "calendar" } });

    // Gmail connect: require the mailbox scope + a known address, then provision the
    // XOAUTH2 mailbox and land on the Mail tab. (If the user unticked Gmail on the
    // consent screen, tok.scope won't include it — send them back to reconnect.)
    if (intent === "gmail") {
      if (!(tok.scope ?? "").split(/\s+/).includes(GMAIL_SCOPE)) return fail("no_gmail_scope");
      if (!email) return fail("no_email");
      await createGoogleMailbox(user.id, email);
      return NextResponse.redirect(`${app}/settings/email?connected=1`);
    }
    return NextResponse.redirect(`${app}/settings/calendar?connected=1`);
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.redirect(`${app}/login`);
    console.error("[gcal/oauth/callback] failed:", err);
    return fail("exchange");
  }
}
