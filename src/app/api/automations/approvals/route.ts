import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { listPendingActions } from "@/lib/automation/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const idParam = new URL(req.url).searchParams.get("automationId");
    const automationId = idParam ? Number(idParam) : undefined;
    return NextResponse.json({ actions: await listPendingActions(automationId) });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] approvals list failed:" });
  }
}
