import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { listConnectorViews } from "@/lib/connectors/registry";

export const dynamic = "force-dynamic";

/** Full connector widget list: status lights, masked config and usage stats. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ connectors: await listConnectorViews() });
  } catch (err) {
    return handleApiError(err, { tag: "[connectors] list failed:" });
  }
}
