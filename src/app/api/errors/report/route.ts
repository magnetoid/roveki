import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, AuthError } from "@/lib/session";
import { logError } from "@/lib/observability/error-log";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Maximally lax — this is fed by browser error handlers with unpredictable
// payloads; the route String-coerces / typeof-guards every field itself.
const reportSchema = z
  .object({
    message: z.unknown().optional(), // route coerces via String(b.message ?? "")
    stack: z.unknown().optional(), // route typeof-guards
    page: z.unknown().optional(), // route typeof-guards
    breadcrumbs: z.unknown().optional(), // sanitized by logError (bounded, typed)
  })
  .passthrough();

// Per-user in-memory throttle: generous for real errors, stops a hot client
// loop from hammering the table through one session. Per-instance is fine —
// the client also caps itself at 10 reports per session.
const windows = new Map<number, { count: number; resetAt: number }>();
function allow(userId: number): boolean {
  const now = Date.now();
  const w = windows.get(userId);
  if (!w || now > w.resetAt) {
    windows.set(userId, { count: 1, resetAt: now + 10 * 60_000 });
    return true;
  }
  return ++w.count <= 30;
}

/** Browser error intake (ErrorReporter / root boundary) → error log. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!allow(user.id)) return NextResponse.json({ ok: true, throttled: true });

    const parsed = await parseBody(req, reportSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const message = String(b.message ?? "")
      .trim()
      .slice(0, 1000);
    if (!message) return NextResponse.json({ error: "message required" }, { status: 400 });

    await logError({
      source: "client",
      message,
      stack: typeof b.stack === "string" ? b.stack : null,
      page: typeof b.page === "string" ? b.page : null,
      userId: user.id,
      userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      breadcrumbs: Array.isArray(b.breadcrumbs) ? b.breadcrumbs : null,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    // The error reporter must never become an error source itself — and a
    // console.error here would loop straight back into the capture.
    return NextResponse.json({ ok: false });
  }
}
