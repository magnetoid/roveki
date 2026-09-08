import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { verifyStripeKey } from "@/lib/stripe/client";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** Validate the saved Stripe key against the Stripe API (GET /account). */
export async function POST() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json(await verifyStripeKey());
  } catch (err) {
    return handleApiError(err, { tag: "[plugins/stripe] test failed:" });
  }
}
