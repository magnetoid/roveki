import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { listActiveCallsForUser } from "@/lib/calls/calls";

export const dynamic = "force-dynamic";

/** Live calls for the current operator — polled by the global Call HUD. */
export async function GET() {
  try {
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    return NextResponse.json({ calls: await listActiveCallsForUser(user.id) });
  } catch (err) {
    return handleApiError(err);
  }
}
