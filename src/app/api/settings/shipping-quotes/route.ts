import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { setStoreShippingQuotesEnabled } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/**
 * Turn "Get delivery options for this address" on or off for the quote editor.
 *
 * Kept apart from the delivery-policy route rather than folded into it: they
 * change different things and a shared endpoint would make one audit entry mean
 * two possible edits. Admin-only and audited like every other setting that
 * changes what the app will ask an outside system.
 */
const schema = z.object({ enabled: z.boolean() }).passthrough();

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const enabled = parsed.data.enabled;
    await setStoreShippingQuotesEnabled(enabled);
    await audit({
      userId: user.id,
      action: "settings.shipping_quotes",
      entity: "settings",
      entityId: "shipping",
      detail: { enabled },
    });
    return NextResponse.json({ ok: true, enabled });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/shipping-quotes] POST failed:" });
  }
}
