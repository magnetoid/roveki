import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { verifySuperKey } from "@/lib/superpayments/client";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** Validate the saved Super Payments key against the API (list payment-links). */
export async function POST() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json(await verifySuperKey());
  } catch (err) {
    return handleApiError(err, { tag: "[plugins/superpayments] test failed:" });
  }
}
