import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { saveStaffSubscription } from "@/lib/push";
import { getPushConfig } from "@/lib/settings";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route's own `!b.endpoint` check validates.
const subscribeSchema = z
  .object({
    endpoint: z.custom<string>().optional(), // required-check + passed to saveStaffSubscription
    keys: z.custom<{ p256dh?: string; auth?: string }>().optional(), // required-check + passed through
  })
  .passthrough();

/** Register the signed-in user's browser for staff push notifications.
 * Session-gated (unlike the public website-visitor subscribe). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const cfg = await getPushConfig();
    if (!cfg.configured) {
      return NextResponse.json(
        { error: "Push isn't set up yet — an admin needs to generate VAPID keys in Settings → Web Push." },
        { status: 503 },
      );
    }
    const parsed = await parseBody(req, subscribeSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!b.endpoint || !b.keys?.p256dh || !b.keys?.auth) {
      return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
    }
    await saveStaffSubscription({
      userId: user.id,
      endpoint: b.endpoint,
      p256dh: b.keys.p256dh,
      auth: b.keys.auth,
      userAgent: req.headers.get("user-agent"),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[push/staff/subscribe] failed:" });
  }
}
