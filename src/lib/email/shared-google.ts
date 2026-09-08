/**
 * Shared company inbox connected via Google OAuth (one-click, no app password).
 *
 * This mints a fresh XOAUTH2 access token for the shared mailbox from its stored
 * refresh token, using the org's Google OAuth app. It is deliberately separate
 * from the per-user Google connection (lib/gcal/accounts) so connecting the
 * shared inbox never touches — or is limited by — any individual admin's personal
 * Google (calendar/tasks) grant.
 */
import { getGoogleCalendarConfig, getSharedGoogleMailbox, setSharedGoogleMailbox } from "@/lib/settings";
import { refreshAccess } from "@/lib/gcal/client";

/** A fresh access token + address for the shared Google inbox, or null if it
 * isn't connected. Throws only if the OAuth app itself is unconfigured or Google
 * rejects the refresh — the poll/send callers surface that as the mailbox error. */
export async function sharedGoogleAccessToken(): Promise<{ email: string; accessToken: string } | null> {
  const box = await getSharedGoogleMailbox();
  if (!box) return null;
  const cfg = await getGoogleCalendarConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error("Google OAuth app isn't configured — set the client ID/secret in Super Admin first.");
  }
  const tok = await refreshAccess({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: box.refreshToken });
  // Persist a rotated refresh token if Google returns one — keeping the stale one
  // would fail the next refresh (invalid_grant) and silently kill the shared inbox.
  if (tok.refresh_token && tok.refresh_token !== box.refreshToken) {
    await setSharedGoogleMailbox(box.email, tok.refresh_token);
  }
  return { email: box.email, accessToken: tok.access_token };
}
