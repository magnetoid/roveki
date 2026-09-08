// src/lib/gcal/accounts.ts
//
// Per-user Google Calendar connection storage + token lifecycle. Refresh/access
// tokens are encrypted at rest (AES-256-GCM via lib/crypto). One row per user.
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { googleCalendarAccounts, type GoogleCalendarAccount } from "@/db/schema";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { getGoogleCalendarConfig } from "@/lib/settings";
import { refreshAccess, GcalError, CAL_EVENTS_SCOPE, GTASKS_SCOPE, GMAIL_SCOPE } from "@/lib/gcal/client";

export async function getGcalAccount(userId: number): Promise<GoogleCalendarAccount | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(googleCalendarAccounts)
    .where(eq(googleCalendarAccounts.userId, userId))
    .limit(1);
  return row ?? null;
}

export async function listActiveGcalAccounts(): Promise<GoogleCalendarAccount[]> {
  const db = await getDb();
  return db.select().from(googleCalendarAccounts).where(eq(googleCalendarAccounts.active, true));
}

/** Store (or refresh) a user's connection after an OAuth exchange. `scopes` is the
 * space-separated scope string Google returned, so we know whether Tasks is granted.
 * `tasksSync` is preserved across reconnects (not in the upsert set). */
export async function upsertGcalAccount(input: {
  userId: number;
  googleEmail: string | null;
  refreshToken: string;
  accessToken: string;
  expiresInSec: number;
  scopes?: string | null;
}): Promise<void> {
  const db = await getDb();
  const now = new Date();
  const values = {
    userId: input.userId,
    googleEmail: input.googleEmail,
    refreshTokenEnc: encryptSecret(input.refreshToken),
    accessTokenEnc: encryptSecret(input.accessToken),
    accessTokenExpiresAt: new Date(now.getTime() + (input.expiresInSec - 60) * 1000),
    active: true,
    lastError: null,
    scopes: input.scopes ?? null,
    syncToken: null, // force a fresh full sync on (re)connect
    updatedAt: now,
  };
  await db
    .insert(googleCalendarAccounts)
    .values(values)
    .onConflictDoUpdate({
      // Preserve the user's Tasks opt-in + its cursor across reconnects.
      target: googleCalendarAccounts.userId,
      set: values,
    });
}

/** Does this connection have the Calendar events scope? A Gmail-only connect
 * shares this same account row but grants no Calendar scope — without this check
 * the calendar sync would call the API and get a 403 on every run. */
export function hasCalendarScope(account: GoogleCalendarAccount): boolean {
  return (account.scopes ?? "").split(/\s+/).includes(CAL_EVENTS_SCOPE);
}

/** Does this connection have the Google Tasks scope? (Connections made before the
 * scope was added won't, and need a reconnect.) */
export function hasTasksScope(account: GoogleCalendarAccount): boolean {
  return (account.scopes ?? "").split(/\s+/).includes(GTASKS_SCOPE);
}

/** Does this connection have the Gmail (IMAP/SMTP) scope? Needed for the personal
 * Gmail inbox — a calendar-only connection won't have it until a Gmail reconnect. */
export function hasGmailScope(account: GoogleCalendarAccount): boolean {
  return (account.scopes ?? "").split(/\s+/).includes(GMAIL_SCOPE);
}

/** Active connections that have opted into Tasks sync — for the cron. */
export async function listTasksSyncAccounts(): Promise<GoogleCalendarAccount[]> {
  const db = await getDb();
  return db
    .select()
    .from(googleCalendarAccounts)
    .where(and(eq(googleCalendarAccounts.active, true), eq(googleCalendarAccounts.tasksSync, true)));
}

export async function setTasksSync(userId: number, enabled: boolean): Promise<void> {
  const db = await getDb();
  await db
    .update(googleCalendarAccounts)
    .set({ tasksSync: enabled, updatedAt: new Date() })
    .where(eq(googleCalendarAccounts.userId, userId));
}

export async function setTasksSyncState(
  userId: number,
  patch: { taskListId?: string | null; tasksSyncedAt?: Date; tasksSyncError?: string | null },
): Promise<void> {
  const db = await getDb();
  await db
    .update(googleCalendarAccounts)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(googleCalendarAccounts.userId, userId));
}

export async function deleteGcalAccount(userId: number): Promise<void> {
  const db = await getDb();
  await db.delete(googleCalendarAccounts).where(eq(googleCalendarAccounts.userId, userId));
}

/** A valid access token for the account, refreshing (and persisting) if expired. */
export async function getValidAccessToken(account: GoogleCalendarAccount): Promise<string> {
  if (
    account.accessTokenEnc &&
    account.accessTokenExpiresAt &&
    account.accessTokenExpiresAt.getTime() > Date.now() + 30_000
  ) {
    return decryptSecret(account.accessTokenEnc);
  }
  const cfg = await getGoogleCalendarConfig();
  if (!cfg.clientId || !cfg.clientSecret) throw new GcalError("Google Calendar OAuth app is not configured.", 500);
  const tok = await refreshAccess({
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    refreshToken: decryptSecret(account.refreshTokenEnc),
  });
  const db = await getDb();
  await db
    .update(googleCalendarAccounts)
    .set({
      accessTokenEnc: encryptSecret(tok.access_token),
      accessTokenExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
      // Google occasionally rotates the refresh token (long inactivity, security
      // events). If we keep the stale one the NEXT refresh fails invalid_grant and
      // the whole account dies — taking Calendar, Tasks and the Google mailbox that
      // mints from this row with it. Persist the new one whenever it's returned.
      ...(tok.refresh_token ? { refreshTokenEnc: encryptSecret(tok.refresh_token) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(googleCalendarAccounts.userId, account.userId));
  return tok.access_token;
}

export async function setSyncState(
  userId: number,
  patch: { syncToken?: string | null; lastSyncedAt?: Date; lastError?: string | null },
): Promise<void> {
  const db = await getDb();
  await db
    .update(googleCalendarAccounts)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(googleCalendarAccounts.userId, userId));
}
