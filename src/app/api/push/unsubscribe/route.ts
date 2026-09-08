import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteSubscription } from "@/lib/push";
import { rateLimit } from "@/lib/redis";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast (public, cross-origin) — kept as a whole-body
// custom so any well-formed JSON is accepted exactly as before (the route's own
// `!endpoint || !auth` check validates); only malformed JSON now 400s.
const unsubscribeSchema = z.custom<{
  endpoint?: string;
  auth?: string;
  keys?: { auth?: string };
  subscription?: { endpoint?: string; keys?: { auth?: string } };
}>();

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

function clientIp(req: Request): string | null {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(req: Request) {
  try {
    const ip = clientIp(req);
    if (ip) {
      const { ok } = await rateLimit(`push-unsub:${ip}`, 60, 600);
      if (!ok) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: CORS });
    }
    const parsed = await parseBody(req, unsubscribeSchema);
    if (!parsed.ok) {
      // Keep this public endpoint's CORS on the malformed-body 400.
      for (const [k, v] of Object.entries(CORS)) parsed.response.headers.set(k, v);
      return parsed.response;
    }
    const body = parsed.data;
    const endpoint = body.endpoint ?? body.subscription?.endpoint;
    // Ownership proof: only the subscriber's own browser holds the `auth` secret.
    const auth = body.auth ?? body.keys?.auth ?? body.subscription?.keys?.auth;
    if (!endpoint || !auth) {
      return NextResponse.json({ error: "Missing endpoint or auth" }, { status: 400, headers: CORS });
    }
    await deleteSubscription(endpoint, auth);
    // Idempotent: a non-matching (endpoint, auth) pair still returns ok so callers
    // can't probe which endpoints exist.
    return NextResponse.json({ ok: true }, { headers: CORS });
  } catch (err) {
    const res = handleApiError(err, { tag: "[push/unsubscribe] POST failed:" });
    for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
    return res;
  }
}
