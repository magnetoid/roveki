/**
 * Signed session token for multi-user auth — no external dependency.
 *
 * The cookie is `<base64url(payload)>.<HMAC-SHA256>` where payload is
 * `userId|role|expiry`. The HMAC (keyed by AUTH_SECRET) makes it unforgeable,
 * and embedding the role lets the proxy gate pages without a DB hit. Sensitive
 * mutations should still re-check the role against the DB (see lib/session.ts).
 *
 * Uses Web Crypto only, so it runs in the proxy (Node) and route handlers alike.
 * Password hashing + the users table live in lib/users.ts (server-only).
 */

export const SESSION_COOKIE = "roveki_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, in seconds

// A short-lived token issued after the password step passes but before the TOTP
// step, for accounts with MFA on. It is NOT a session and grants no access.
export const MFA_COOKIE = "roveki_mfa";
export const MFA_CHALLENGE_MAX_AGE = 5 * 60; // 5 minutes, in seconds

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sign(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return toB64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Constant-time equality for shared secrets (webhook `?key=`, cron bearer, MCP
 * token). Returns false when either side is missing. Use instead of `===`/`!==`
 * so the comparison time doesn't leak how many characters matched.
 */
export function secretsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return constantTimeEqual(a, b);
}

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  // The dev fallback is publicly known — with it, anyone can forge an admin
  // cookie. Never accept it outside local development.
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new Error("AUTH_SECRET is not set — refusing to sign/verify sessions in production.");
  }
  return "roveki-dev-secret-change-me";
}

export interface SessionPayload {
  userId: number;
  role: string;
  /** Snapshot of the user's sessionVersion when the token was minted. A later
   * bump (deactivate / role / password / logout-all) makes getCurrentUser reject
   * this token. Absent in legacy 3-part tokens → treated as 0. */
  sessionVersion: number;
  /** Whether the user had 2FA enrolled when the token was minted. Read by the
   * proxy (edge) to redirect not-yet-enrolled users under a "required" policy
   * before any page renders — it never widens access (server-side requireUser()
   * stays authoritative). Absent in legacy 3/4-part tokens → undefined. */
  mfaEnrolled?: boolean;
}

export async function createSession(s: SessionPayload): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  const enrolled = s.mfaEnrolled ? 1 : 0;
  const body = toB64Url(encoder.encode(`${s.userId}|${s.role}|${exp}|${s.sessionVersion ?? 0}|${enrolled}`));
  return `${body}.${await sign(body)}`;
}

export async function verifySession(
  token: string | undefined,
): Promise<SessionPayload | null> {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!constantTimeEqual(sig, await sign(body))) return null;

  let payload: string;
  try {
    payload = decoder.decode(fromB64Url(body));
  } catch {
    return null;
  }
  const parts = payload.split("|");
  // 5-part tokens carry the mfaEnrolled claim; 4-part carry sessionVersion;
  // legacy 3-part predate both. Missing fields default (version 0, enrolled
  // undefined) so a deploy never mass-logs-out or mass-redirects existing users.
  if (parts.length < 3 || parts.length > 5) return null;
  const userId = Number(parts[0]);
  const role = parts[1];
  const exp = Number(parts[2]);
  const sessionVersion = parts.length >= 4 ? Number(parts[3]) : 0;
  const mfaEnrolled = parts.length >= 5 ? parts[4] === "1" : undefined;
  if (!Number.isInteger(userId) || !role) return null;
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return null;
  if (!Number.isInteger(sessionVersion)) return null;
  return { userId, role, sessionVersion, mfaEnrolled };
}

/**
 * A short-lived signed token proving the password step passed, pending a TOTP
 * code. Namespaced with an "mfa|" prefix so verifySession (which needs a numeric
 * first field) can never accept it as a real session.
 */
export async function createMfaChallenge(userId: number): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + MFA_CHALLENGE_MAX_AGE;
  const body = toB64Url(encoder.encode(`mfa|${userId}|${exp}`));
  return `${body}.${await sign(body)}`;
}

/** Returns the userId from a valid, unexpired MFA challenge, else null. */
export async function verifyMfaChallenge(token: string | undefined): Promise<number | null> {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!constantTimeEqual(sig, await sign(body))) return null;
  let payload: string;
  try {
    payload = decoder.decode(fromB64Url(body));
  } catch {
    return null;
  }
  const parts = payload.split("|");
  if (parts.length !== 3 || parts[0] !== "mfa") return null;
  const userId = Number(parts[1]);
  const exp = Number(parts[2]);
  if (!Number.isInteger(userId)) return null;
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return null;
  return userId;
}
