import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/auth";
import { isPublicPath } from "@/lib/auth/public-paths";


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
    // There used to be a "required"-2FA pre-check here, reading the policy from
    // Vercel Edge Config so an unenrolled user was redirected before any page's
    // server component ran. It is gone with the rest of the Vercel coupling: the
    // proxy runs in the edge runtime and cannot read Postgres, and off Vercel the
    // read always returned undefined, so the check had been inert since the move.
    //
    // Nothing is weaker for it. That pre-check was explicitly a defence-in-depth
    // optimisation; enforcement is, and always was, server-side — requireUser()
    // refuses an unenrolled user under a "required" policy, and AppShell renders
    // the blocking enrollment gate. An unenrolled user reaches /mfa-setup and
    // /api/account/mfa/* the same way they reach anything else: they have a
    // session, and a session passes through here.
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
