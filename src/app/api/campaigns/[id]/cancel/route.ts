import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { cancelCampaign } from "@/lib/campaigns/store";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const ok = await cancelCampaign(id);
    if (!ok) return NextResponse.json({ error: "Campaign is already finished" }, { status: 400 });
    await audit({ userId: user.id, action: "campaign.cancel", entity: "campaign", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] cancel failed:" });
  }
}
