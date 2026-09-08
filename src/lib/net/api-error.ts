import { NextResponse } from "next/server";
import { AuthError } from "@/lib/session";
import { currentRequestId } from "@/lib/observability/context";

/**
 * Standard API error response, shared by route handlers so the auth/500 tail
 * isn't re-typed in every route.
 *
 * - `AuthError` (from requireUser/requireRole) → its own status + message
 *   (401 unauthenticated, 403 forbidden, …).
 * - anything else → logged (with the route's usual tag) and returned as a
 *   generic 500 so an unexpected throw never leaks internals to the client.
 *   The 500 body carries the request's correlation id (`requestId`) — the
 *   same id stored with the captured error — so a user-reported failure can
 *   be matched to its exact row in Super Admin → Errors.
 *
 *   } catch (err) {
 *     return handleApiError(err, { tag: "[deals] create failed:" });
 *   }
 *
 * Routes that need extra branches (e.g. ContactExistsError → 409) keep those
 * checks and call this only for the final fall-through.
 */
export function handleApiError(
  err: unknown,
  opts: { tag?: string; message?: string } = {},
): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error(opts.tag ?? "[api] unhandled error:", err);
  const requestId = currentRequestId();
  return NextResponse.json(
    { error: opts.message ?? "failed", ...(requestId ? { requestId } : {}) },
    { status: 500 },
  );
}
