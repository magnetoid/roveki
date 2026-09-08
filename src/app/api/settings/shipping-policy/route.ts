import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { setShippingPolicy, SHIPPING_POLICY_MAX } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const schema = z.object({ policy: z.string().max(SHIPPING_POLICY_MAX * 2) }).passthrough();

/**
 * Save the delivery policy the quote editor's suggestion is derived from.
 *
 * Admin-only and audited, because it is the input to a number that becomes a
 * customer's delivery charge. The length limit is enforced again in
 * setShippingPolicy — the schema bound here is only to reject an obviously
 * hostile body before it reaches the settings blob.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const policy = parsed.data.policy ?? "";
    await setShippingPolicy(policy);
    await audit({
      userId: user.id,
      action: "settings.shipping_policy",
      entity: "settings",
      entityId: "shipping",
      // The policy is not a secret, but it can run to pages — record whether it
      // was set or cleared and how big, not the whole document in every row.
      detail: { chars: policy.trim().length, cleared: !policy.trim() },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/shipping-policy] POST failed:" });
  }
}
