// src/lib/gcal/client.ts
//
// Google Calendar OAuth + REST client — raw fetch, no SDK (mirrors lib/backup/
// drive.ts). Covers the authorization-code flow (per-user connect), token
// refresh, userinfo, and the Calendar v3 event endpoints used by the two-way sync.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const CAL_BASE = "https://www.googleapis.com/calendar/v3";

/** Scope for reading/writing the user's calendar events (the calendar sync). Used
 * both to request consent and to tell whether a stored connection can reach the
 * Calendar API — a Gmail-only grant (which shares this account row) won't have it. */
export const CAL_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

/** Scope needed for the Google Tasks sync — used to tell whether a stored
 * connection (which may predate the Tasks scope) can reach Tasks yet. */
export const GTASKS_SCOPE = "https://www.googleapis.com/auth/tasks";

/** openid+email to identify the account; calendar.events for the calendar sync;
 * tasks for the (opt-in) Google Tasks two-way sync. One consent covers both. */
export const GCAL_SCOPES = ["openid", "email", CAL_EVENTS_SCOPE, GTASKS_SCOPE].join(" ");

/** Full IMAP/SMTP access for the personal Gmail inbox (XOAUTH2). A Google
 * "restricted scope": needs the OAuth app to be Internal (Workspace) or a CASA
 * audit — see the Mail settings tab. */
export const GMAIL_SCOPE = "https://mail.google.com/";

/** Scopes for the one-click "Connect Gmail" flow — identity + full mailbox. With
 * include_granted_scopes, a user who already connected Calendar/Tasks keeps them. */
export const GMAIL_SCOPES = ["openid", "email", GMAIL_SCOPE].join(" ");

export class GcalError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "GcalError";
    this.status = status;
  }
}

/** Pull the machine reason out of a Google API error body (`{error:{errors:[{reason}],
 * status, message}}`) so a failed call names WHY, not just the HTTP code. Best-effort
 * — returns "" if the body isn't the expected JSON shape. */
async function gErrorReason(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as {
      error?: { status?: string; message?: string; errors?: Array<{ reason?: string }> };
    };
    return body.error?.errors?.[0]?.reason || body.error?.status || body.error?.message || "";
  } catch {
    return "";
  }
}

export function buildAuthUrl(opts: { clientId: string; redirectUri: string; state: string; scope?: string }): string {
  const p = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: opts.scope ?? GCAL_SCOPES,
    access_type: "offline", // ask for a refresh token
    prompt: "consent", // force the refresh token even on re-connect
    include_granted_scopes: "true",
    state: opts.state,
  });
  return `${AUTH_URL}?${p.toString()}`;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new GcalError(`Google token request failed (${res.status}): ${(await res.text()).slice(0, 200)}`, res.status);
  return (await res.json()) as TokenResponse;
}

export function exchangeCode(opts: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<TokenResponse> {
  return tokenRequest({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    code: opts.code,
    redirect_uri: opts.redirectUri,
    grant_type: "authorization_code",
  });
}

export function refreshAccess(opts: { clientId: string; clientSecret: string; refreshToken: string }): Promise<TokenResponse> {
  return tokenRequest({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    refresh_token: opts.refreshToken,
    grant_type: "refresh_token",
  });
}

/**
 * Verify the OAuth client id/secret are valid WITHOUT a user consent flow: send a
 * deliberately-bogus refresh-token grant. Google answers `invalid_grant` when it
 * recognises the client (→ credentials are good, the grant is just bad) or
 * `invalid_client` when the id/secret are wrong. Never throws.
 */
export async function verifyOAuthApp(opts: { clientId: string; clientSecret: string }): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        refresh_token: "verification-probe-not-a-real-token",
        grant_type: "refresh_token",
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (d.error === "invalid_grant") return { ok: true }; // client recognised → creds valid
    if (d.error === "invalid_client") return { ok: false, error: "Google rejected the client ID or secret." };
    if (res.ok) return { ok: true }; // unexpected success — treat as working
    return { ok: false, error: d.error_description ?? d.error ?? `Unexpected response (${res.status}).` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Verification request failed." };
  }
}

export async function fetchEmail(accessToken: string): Promise<string | null> {
  const res = await fetch(USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const d = (await res.json().catch(() => ({}))) as { email?: string };
  return d.email ?? null;
}

/* --------------------- Sign in with Google (login) ---------------------- */

/** Minimal scopes for platform sign-in — identity only, no Calendar/Tasks. */
export const LOGIN_SCOPES = ["openid", "email", "profile"].join(" ");

/** Authorization URL for the login flow (identity only; no offline/refresh token). */
export function buildLoginAuthUrl(opts: { clientId: string; redirectUri: string; state: string }): string {
  const p = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: LOGIN_SCOPES,
    state: opts.state,
  });
  return `${AUTH_URL}?${p.toString()}`;
}

/** Userinfo including whether Google has verified the email — a login must never
 * trust an UNverified email (it could be attacker-controlled). */
export async function fetchUserInfo(accessToken: string): Promise<{ email: string | null; emailVerified: boolean }> {
  const res = await fetch(USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { email: null, emailVerified: false };
  const d = (await res.json().catch(() => ({}))) as { email?: string; email_verified?: boolean };
  return { email: d.email ?? null, emailVerified: d.email_verified === true };
}

/* ------------------------------- events --------------------------------- */

export interface GDateTime {
  dateTime?: string; // RFC3339 with offset
  date?: string; // all-day yyyy-mm-dd
  timeZone?: string;
}
export interface GEvent {
  id: string;
  status?: string; // confirmed | cancelled
  summary?: string;
  description?: string;
  location?: string;
  start?: GDateTime;
  end?: GDateTime;
  htmlLink?: string;
}
export interface EventsListResponse {
  items?: GEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

function cal(calendarId: string): string {
  return `${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events`;
}

/**
 * List events. With a `syncToken` this is an incremental pull (only changes,
 * incl. cancellations); Google returns 410 when the token has expired and a full
 * resync is needed. Without one, pass a `timeMin`/`timeMax` window.
 */
export async function listEvents(
  accessToken: string,
  calendarId: string,
  opts: { syncToken?: string | null; timeMin?: string; timeMax?: string; pageToken?: string },
): Promise<EventsListResponse> {
  const p = new URLSearchParams({ singleEvents: "true", showDeleted: "true", maxResults: "250" });
  if (opts.syncToken) {
    p.set("syncToken", opts.syncToken);
  } else {
    if (opts.timeMin) p.set("timeMin", opts.timeMin);
    if (opts.timeMax) p.set("timeMax", opts.timeMax);
    // Deliberately NO orderBy: Google omits nextSyncToken whenever orderBy is
    // set, so requesting startTime order silently disables incremental sync —
    // every poll then re-pulls the whole 30+180-day window. The consumer upserts
    // each event by id, so order is irrelevant here.
  }
  if (opts.pageToken) p.set("pageToken", opts.pageToken);

  const res = await fetch(`${cal(calendarId)}?${p.toString()}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 410) throw new GcalError("sync token expired — full resync needed", 410);
  if (!res.ok) {
    // Surface Google's reason (e.g. insufficientPermissions, rateLimitExceeded) —
    // a bare status makes a 403 impossible to triage.
    const reason = await gErrorReason(res);
    throw new GcalError(`Google list events failed (${res.status}${reason ? `: ${reason}` : ""})`, res.status);
  }
  return (await res.json()) as EventsListResponse;
}

export async function insertEvent(accessToken: string, calendarId: string, body: Partial<GEvent>): Promise<GEvent> {
  const res = await fetch(cal(calendarId), {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new GcalError(`Google insert event failed (${res.status})`, res.status);
  return (await res.json()) as GEvent;
}

export async function patchEvent(accessToken: string, calendarId: string, eventId: string, body: Partial<GEvent>): Promise<GEvent> {
  const res = await fetch(`${cal(calendarId)}/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new GcalError(`Google patch event failed (${res.status})`, res.status);
  return (await res.json()) as GEvent;
}

export async function deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<void> {
  const res = await fetch(`${cal(calendarId)}/${encodeURIComponent(eventId)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  // 404/410 = already gone — treat as success.
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new GcalError(`Google delete event failed (${res.status})`, res.status);
  }
}
