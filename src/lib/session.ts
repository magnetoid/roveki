/**
 * Server-side session helpers for route handlers and server components.
 * The proxy gates pages using only the signed cookie (fast); these helpers
 * additionally hydrate the user from the DB so role/active are authoritative
 * for sensitive checks.
 */
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/auth";
import { getUserById } from "@/lib/auth/users";
import { getMfaPolicy, getRoleAccess } from "@/lib/settings";
import { canSeeCommerce, ROLE_SETS } from "@/lib/roles";
import { enterRequestContext, type RequestContext } from "@/lib/observability/context";
import type { User } from "@/db/schema";

/**
 * Open the request's observability context, and return it live.
 *
 * MUST be called before the first `await` in its caller, and does no awaiting of
 * its own. That ordering is the entire point: `AsyncLocalStorage.enterWith()`
 * binds the store to the currently-executing async resource, and after an
 * `await` that resource is no longer the caller's — so the context was invisible
 * to everyone above. The symptom was silent and total: every 500 response body
 * carried no `requestId`, and every Super Admin error-log row had null
 * requestId and null user, so a reported error could not be tied to anything in
 * the logs. Only /api/cron worked, because it enters its context directly.
 *
 * The proxy-stamped id therefore cannot be read up front — `headers()` is async
 * in Next 16 — so we mint one now and adopt the real one the moment headers
 * resolve. The returned object IS the one in the store, so mutating it updates
 * every later reader; the window in which the minted id is visible is the few
 * microtasks before the first await settles.
 *
 * Best-effort throughout: observability must never break a request.
 */
function beginRequestContext(): RequestContext {
  const ctx = enterRequestContext({});
  void headers()
    .then((h) => {
      const stamped = h.get("x-request-id");
      if (stamped) ctx.requestId = stamped;
      ctx.path ??= h.get("x-invoke-path") ?? h.get("next-url");
      ctx.method ??= h.get("x-invoke-method");
    })
    .catch(() => {
      /* outside a request scope (build, script) — keep the minted id */
    });
  return ctx;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

/**
 * The current user from the DB, or null if not logged in / inactive / revoked.
 *
 * Memoized per request with React `cache()`. A single page render calls this
 * several times — the layout, the page itself, and whichever helpers hydrate a
 * user — and each call was re-reading the cookie, re-verifying the session and
 * re-fetching the row. On neon-http (one connection per query) that is a real
 * network round trip each time, on literally every page.
 *
 * `cache()` scopes the memo to one render pass, so there is no cross-request
 * leakage: two concurrent visitors never share an entry.
 */
export const getCurrentUser = cache(async function getCurrentUser(): Promise<User | null> {
  // FIRST statement, before any await — see beginRequestContext.
  const ctx = beginRequestContext();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await verifySession(token);
  if (!session) return null;
  const user = await getUserById(session.userId);
  if (!user || !user.active) return null;
  // Reject tokens minted before the user's session was invalidated (deactivate,
  // role change, password change, "log out everywhere"). This is what makes those
  // actions take effect immediately instead of waiting out the 30-day cookie.
  if ((user.sessionVersion ?? 0) !== session.sessionVersion) return null;
  // Every authed request funnels through here — the one spot to correlate the
  // request id (proxy-stamped) and user into the observability context.
  ctx.userId = user.id;
  return user;
});

/**
 * Throws AuthError(401) if not logged in. When the workspace REQUIRES two-factor
 * and this user hasn't enrolled, it also fails closed with 403 — so a password-
 * only session can't reach any route except the enrollment endpoints (which pass
 * `allowPendingMfa`). This is the SERVER-side half of the "required" policy; the
 * client gate only hides the UI. Covers every requireUser/requireRole caller.
 */
export async function requireUser(opts?: { allowPendingMfa?: boolean }): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("unauthorized", 401);
  if (!opts?.allowPendingMfa && !user.mfaEnabled && (await getMfaPolicy()) === "required") {
    throw new AuthError("Two-factor setup required.", 403);
  }
  return user;
}

/**
 * Server-component guard for authenticated data pages: redirects to /login when
 * there's no active user. The proxy blocks users without a valid cookie, but a
 * DEACTIVATED user keeps a valid signed cookie until it expires — since
 * `getCurrentUser` returns null for inactive users, this is what stops them
 * reading data pages (orders, companies, products, …). Returns the user.
 *
 * When the workspace REQUIRES 2FA and the user hasn't enrolled, it redirects to
 * /mfa-setup — this is the DB-authoritative half of the "required" policy for
 * PAGES: it stops the page's server component from running (and shipping its data
 * in the RSC payload) before the client gate hides it. It does NOT depend on Edge
 * Config, so the crown-jewel data pages are safe even when the edge check is off.
 */
export async function requirePageUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.mfaEnabled && (await getMfaPolicy()) === "required") redirect("/mfa-setup");
  return user;
}

/**
 * Page guard for the store/commerce surfaces (Store Pulse, Analytics, Orders,
 * Products, Website, Playbook). Everything requirePageUser enforces, plus a redirect
 * to the CRM home for commerce-blind roles (the CRM seat) so they can't reach the
 * store's revenue analytics by typing the URL.
 */
export async function requireCommerceUser(): Promise<User> {
  const user = await requirePageUser();
  if (!canSeeCommerce(user.role, await getRoleAccess())) redirect("/dashboard");
  return user;
}

/**
 * Page guard for the selling surfaces (order drafts/quotes). Uses EXACTLY the set
 * their APIs use — `commerceSalesUp`, which names the commerce-blind crm role as a
 * deliberate exclusion — so page access and action access can never disagree.
 * Without it a support-role user could type the URL and read every quote (customer
 * emails, coupon codes, live pay-links, internal notes) that the API layer denies
 * them, then get a bare 403 from every button on the page.
 */
export async function requireSalesCommerceUser(): Promise<User> {
  const user = await requirePageUser();
  if (!(ROLE_SETS.commerceSalesUp as string[]).includes(user.role)) redirect("/dashboard");
  return user;
}

/** Throws AuthError(403) if the user's role isn't in the allowed list. */
export async function requireRole(...roles: string[]): Promise<User> {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw new AuthError("forbidden", 403);
  return user;
}

/**
 * Route-handler guard: returns a 401/403 JSON response when the session is
 * missing/inactive or the role isn't allowed, else null. Lets handlers do
 * `const denied = await guardRole("admin"); if (denied) return denied;`
 * without wrapping the whole body in try/catch.
 */
export async function guardRole(...roles: string[]): Promise<NextResponse | null> {
  try {
    if (roles.length) await requireRole(...roles);
    else await requireUser();
    return null;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
