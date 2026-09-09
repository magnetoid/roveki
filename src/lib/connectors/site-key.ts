import { NextRequest, NextResponse } from "next/server";
import { chatWidgetKey } from "@/lib/settings";
import { secretsMatch } from "@/lib/auth/auth";

/**
 * Authenticate a request by the publishable site key — the same key the embed
 * scripts, the WordPress plugin and the Woo ingest trigger all use. Read from
 * `?key=` or the `x-roveki-key` header and matched constant-time.
 *
 * Returns `{ ok: true, key }` with the caller-provided key (some callers echo it
 * back into a download URL), or `{ ok: false, response }` with the 503/401 to
 * return immediately:
 *
 *   const auth = await requireSiteKey(req);
 *   if (!auth.ok) return auth.response;
 */
export async function requireSiteKey(
  req: NextRequest,
): Promise<{ ok: true; key: string } | { ok: false; response: NextResponse }> {
  const provided = new URL(req.url).searchParams.get("key") ?? req.headers.get("x-roveki-key") ?? "";
  const key = await chatWidgetKey();
  if (!key) return { ok: false, response: NextResponse.json({ error: "Site key not configured" }, { status: 503 }) };
  if (!secretsMatch(provided, key)) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  return { ok: true, key: provided };
}
