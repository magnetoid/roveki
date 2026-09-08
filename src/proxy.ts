import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/auth";
import { isPublicPath } from "@/lib/auth/public-paths";
import { getEdgeMfaPolicy } from "@/lib/runtime/edge-config";

/** Paths a not-yet-enrolled user must still reach so they CAN enrol / sign out.
 * (/api/auth/* and /login are already handled by the always-reachable list above.) */
function isMfaEnrollPath(pathname: string): boolean {
  return pathname === "/mfa-setup" || pathname.startsWith("/api/account/mfa/");
}

/**
 * Pass the request through with a correlation id stamped on it. Every request
 * gets an `x-request-id` (kept if a proxy/CDN already set one) that the server
 * side adopts into its observability context — so one id ties together the
 * structured logs, the error log and the JSON body of a 500 for this request.
 * Edge-safe (crypto.randomUUID; no node imports).
 */
/** A correlation id we're willing to adopt from upstream: short and boring.
 * Anything else is a client trying to poison the trail — either by planting a
 * multi-kilobyte value on rows we store, or by reusing another user's id so a
 * search for it lands on their requests too. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

function passThrough(req: NextRequest): NextResponse {
  const headers = new Headers(req.headers);
  const inbound = headers.get("x-request-id");
  if (!inbound || !SAFE_REQUEST_ID.test(inbound)) {
    headers.set("x-request-id", crypto.randomUUID().replace(/-/g, "").slice(0, 12));
  }
  return NextResponse.next({ request: { headers } });
}

/**
 * Next.js 16 Proxy (formerly `middleware`). Multi-user gate: every route
 * requires a valid signed session except the login screen, the auth API and
 * the cron endpoint (which authenticates with CRON_SECRET).
 */
export const config = {
  // Run on everything except Next internals and static asset files.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpe?g|gif|svg|ico|webp|woff2?)$).*)",
  ],
};

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Always reachable: the login screen, the auth API, the cron endpoint (which
  // authenticates with CRON_SECRET, not the session cookie), and the endpoints
  // external callers hit with their own credentials. The list itself lives in
  // lib/auth/public-paths.ts so tests can iterate it — see the note there on why
  // an omission fails silently, on someone else's server.
  if (isPublicPath(pathname)) {
    return passThrough(req);
  }

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (session) {
    // "Required"-2FA edge enforcement. Only a token that explicitly says the user
    // hasn't enrolled (mfaEnrolled === false) can be blocked — legacy 3/4-part
    // tokens are `undefined` and skip this entirely, so a deploy never redirects
    // anyone already signed in. Enrolled users (=== true) also pay nothing: only
    // the narrow not-enrolled case does an Edge Config read. This never widens
    // access; server-side requireUser() stays the authoritative gate.
    if (session.mfaEnrolled === false && !isMfaEnrollPath(pathname)) {
      const policy = await getEdgeMfaPolicy();
      if (policy === "required") {
        if (pathname.startsWith("/api/")) {
          return NextResponse.json({ error: "Two-factor setup required." }, { status: 403 });
        }
        const url = req.nextUrl.clone();
        url.pathname = "/mfa-setup";
        url.search = "";
        return NextResponse.redirect(url);
      }
    }
    return passThrough(req);
  }

  // API calls get a 401; page requests redirect to /login (preserving target).
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}
