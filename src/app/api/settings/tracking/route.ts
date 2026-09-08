import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getTrackRequireSignature, setTrackRequireSignature } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const trackingSchema = z
  .object({ requireSignature: z.unknown().optional() }) // route checks === true
  .passthrough();

/** Current tracking-security settings. Super-admin only. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ requireSignature: await getTrackRequireSignature() });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Toggle signed-token enforcement on /api/track. Super-admin only; audited. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, trackingSchema);
    if (!parsed.ok) return parsed.response;
    const on = parsed.data.requireSignature === true;
    await setTrackRequireSignature(on);
    await audit({
      userId: user.id,
      action: "admin.track.require_signature",
      entity: "settings",
      entityId: "trackRequireSignature",
      detail: { on },
    });
    return NextResponse.json({ ok: true, requireSignature: on });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/tracking] failed:" });
  }
}
