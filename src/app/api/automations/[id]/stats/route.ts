import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { getStepStats } from "@/lib/automation/stats";

export const dynamic = "force-dynamic";

/** Per-step + funnel stats for one automation (sales+). Read-only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    return NextResponse.json(await getStepStats(id));
  } catch (err) {
    return handleApiError(err, { tag: "[automations] stats failed:" });
  }
}
