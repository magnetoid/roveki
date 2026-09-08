import { NextResponse } from "next/server";
import { after } from "next/server";
import { verifyClick } from "@/lib/messaging/email-tracking";
import { recordClick } from "@/lib/campaigns/engagement";
import { recordActionClick } from "@/lib/automation/engagement";
import { publicBaseUrl } from "@/lib/settings";
import { rateLimit } from "@/lib/redis";

export const dynamic = "force-dynamic";

/** Click-tracking redirect (public). The signature covers (sendId, url), so
 * only URLs we signed at send time ever redirect — this is NOT an open
 * redirect; anything unverified bounces to the app's public base. */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  // The fallback MUST be absolute — NextResponse.redirect() throws on a relative URL in
  // Next 16. When publicBaseUrl() is empty (self-host without APP_URL) bounce to /login
  // on the request's own origin instead of a bare "/login" (which 500'd the endpoint).
  const home = (await publicBaseUrl()) || new URL("/login", req.url).toString();
  try {
    const { token } = await ctx.params;
    const url = new URL(req.url);
    const u = url.searchParams.get("u") ?? "";
    const s = url.searchParams.get("s") ?? "";
    const parsed = verifyClick(decodeURIComponent(token), u, s);
    if (parsed === null || !/^https?:\/\//i.test(u)) {
      return NextResponse.redirect(home, 302);
    }
    const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const rl = ip ? await rateLimit(`etrack:${ip}`, 240, 60) : { ok: true };
    if (rl.ok) {
      const ua = req.headers.get("user-agent");
      after(() =>
        (parsed.kind === "a" ? recordActionClick(parsed.id, u, ua) : recordClick(parsed.id, u, ua)).catch((e) =>
          console.error("[etrack] click record failed:", e),
        ),
      );
    }
    return NextResponse.redirect(u, 302);
  } catch {
    return NextResponse.redirect(home, 302);
  }
}
