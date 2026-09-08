import { NextResponse } from "next/server";
import { verifyToken } from "@/lib/messaging/email-tracking";
import { recordUnsubscribe } from "@/lib/campaigns/engagement";
import { recordActionUnsubscribe } from "@/lib/automation/engagement";
import { rateLimit } from "@/lib/redis";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** RFC 8058 one-click unsubscribe (public). Mailbox providers POST here with
 * `List-Unsubscribe=One-Click`; the request must be honoured with no
 * interstitial. The /unsubscribe page's confirm button posts here too.
 * GET never acts — scanners prefetch links. */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    // A malformed %-escape makes decodeURIComponent throw — treat as an invalid
    // link (400), never a 500 (public endpoints must degrade gracefully).
    let decoded: string;
    try {
      decoded = decodeURIComponent(token);
    } catch {
      return NextResponse.json({ error: "invalid link" }, { status: 400 });
    }
    const parsed = verifyToken("u", decoded);
    if (parsed === null) return NextResponse.json({ error: "invalid link" }, { status: 400 });
    const sendId = parsed.id;

    const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    // Rate-limit by sendId (the token), NOT by IP: mailbox providers batch RFC 8058
    // one-click POSTs through pooled egress IPs, so an IP cap would 429 legitimate
    // unsubscribes after a bulk send — the provider then reports the opt-out as failed
    // and the recipient stays subscribed (a CAN-SPAM/PECR risk). The token is an
    // unforgeable per-recipient HMAC (invalid ones already rejected above), so a
    // per-send cap bounds abuse without dropping real unsubscribes.
    const rl = await rateLimit(`unsub:${parsed.kind}${sendId}`, 30, 600);
    if (!rl.ok) return NextResponse.json({ error: "too many requests" }, { status: 429 });

    const via = req.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ? "one_click" : "page";
    const ua = req.headers.get("user-agent");
    const result =
      parsed.kind === "a"
        ? await recordActionUnsubscribe(sendId, ua, ip, via)
        : await recordUnsubscribe(sendId, ua, ip, via);
    if (!result) return NextResponse.json({ error: "invalid link" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[etrack] unsubscribe failed:" });
  }
}

export function GET() {
  // Deliberate: acting on GET would let mail scanners unsubscribe people.
  return NextResponse.json({ error: "method not allowed — POST to unsubscribe" }, { status: 405 });
}
