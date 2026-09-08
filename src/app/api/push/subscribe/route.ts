import { NextResponse } from "next/server";
import { z } from "zod";
import { saveSubscription } from "@/lib/push";
import { guardPlugin } from "@/lib/plugins";
import { rateLimit } from "@/lib/redis";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast (public, cross-origin) — kept as a whole-body
// custom so any well-formed JSON is accepted exactly as before (the route's own
// `!sub?.endpoint` check validates); only malformed JSON now 400s.
const subscribeSchema = z.custom<{
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
  visitorId?: string;
  email?: string;
}>();

// Public endpoint — the website snippet POSTs here cross-origin.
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
  // ADR 0020: one gate, one response shape. The CORS headers have to be copied
  // onto it as they are onto every other exit from this handler — it is a
  // cross-origin endpoint, and a 403 the browser cannot read is indistinguishable
  // from the network being down.
  const off = await guardPlugin("webpush");
  if (off) {
    for (const [k, v] of Object.entries(CORS)) off.headers.set(k, v);
    return off;
  }
  // Anti-abuse: this is an unauthenticated cross-origin endpoint (white-label
  // customer sites, so no fixed Origin allow-list is possible). Cap registrations
  // per IP so a script can't flood the table with junk subscriptions.
  const ip = clientIp(req);
  if (ip) {
    const { ok } = await rateLimit(`push-sub:${ip}`, 30, 600);
    if (!ok) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: CORS });
  }
  try {
    const parsed = await parseBody(req, subscribeSchema);
    if (!parsed.ok) {
      // Keep this public endpoint's CORS on the malformed-body 400.
      for (const [k, v] of Object.entries(CORS)) parsed.response.headers.set(k, v);
      return parsed.response;
    }
    const body = parsed.data;
    const sub = body.subscription ?? { endpoint: body.endpoint, keys: body.keys };
    if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
      return NextResponse.json({ error: "Invalid subscription" }, { status: 400, headers: CORS });
    }
    // `body.email` is accepted by the schema (old snippets send it) and then
    // deliberately ignored — see saveSubscription. The response says only that
    // the subscription was stored: reporting whether the address matched a
    // customer turned this into an email-enumeration oracle for anyone who can
    // reach the endpoint, which is everyone.
    await saveSubscription({
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      visitorId: body.visitorId ?? null,
      userAgent: req.headers.get("user-agent"),
    });
    return NextResponse.json({ ok: true }, { headers: CORS });
  } catch (err) {
    const res = handleApiError(err, { tag: "[push/subscribe] POST failed:" });
    for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
    return res;
  }
}
