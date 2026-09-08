import { NextResponse } from "next/server";
import { after } from "next/server";
import { verifyToken, pixelGif } from "@/lib/messaging/email-tracking";
import { recordOpen } from "@/lib/campaigns/engagement";
import { recordActionOpen } from "@/lib/automation/engagement";
import { rateLimit } from "@/lib/redis";

export const dynamic = "force-dynamic";

/** Open-tracking pixel (public, HMAC-token gated). ALWAYS answers with the
 * 1×1 GIF — a broken image in an email is worse than a lost data point — and
 * records the open after the response so the image never waits on the DB. */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const parsed = verifyToken("o", decodeURIComponent(token));
    if (parsed !== null) {
      const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
      const rl = ip ? await rateLimit(`etrack:${ip}`, 240, 60) : { ok: true };
      if (rl.ok) {
        const ua = req.headers.get("user-agent");
        after(() =>
          (parsed.kind === "a" ? recordActionOpen(parsed.id, ua) : recordOpen(parsed.id, ua)).catch((e) =>
            console.error("[etrack] open record failed:", e),
          ),
        );
      }
    }
  } catch {
    /* never fail the pixel */
  }
  return new NextResponse(new Uint8Array(pixelGif()), {
    headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" },
  });
}
