import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { setAttributionWindowDays } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const attributionWindowSchema = z
  .object({ days: z.unknown().optional() }) // route coerces via Number(...) + integer check
  .passthrough();

/** Set the revenue-attribution window: orders placed within N days of an email
 * click count toward that email. Admin-only + audited; reports read it live. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, attributionWindowSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const n = Number(body.days);
    if (!Number.isInteger(n) || n < 1 || n > 30) {
      return NextResponse.json({ error: "Enter a whole number of days (1–30)." }, { status: 400 });
    }
    await setAttributionWindowDays(n);
    await audit({
      userId: user.id,
      action: "settings.attribution_window_days",
      entity: "settings",
      entityId: "attribution",
      detail: { days: n },
    });
    return NextResponse.json({ ok: true, days: n });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/attribution-window] POST failed:" });
  }
}
