import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import {
  getCampaign,
  updateDraft,
  deleteCampaign,
  listSends,
  type CampaignInput,
} from "@/lib/campaigns/store";
import type { CampaignSendStatus } from "@/lib/campaigns/types";

export const dynamic = "force-dynamic";

// Exact permissive twin of the old `as Partial<CampaignInput>` cast —
// updateDraft picks/validates the fields it accepts itself.
const campaignPatchSchema = z.custom<Partial<CampaignInput>>();

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const campaign = await getCampaign(id);
    if (!campaign) return NextResponse.json({ error: "not found" }, { status: 404 });
    const url = new URL(req.url);
    const status = (url.searchParams.get("status") || undefined) as CampaignSendStatus | undefined;
    const offset = Number(url.searchParams.get("offset")) || 0;
    const sends = await listSends(id, { status, offset });
    return NextResponse.json({ campaign, sends: sends.rows, sendsTotal: sends.total });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] get failed:" });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = await parseBody(req, campaignPatchSchema);
    if (!parsed.ok) return parsed.response;
    const patch = parsed.data;
    const ok = await updateDraft(id, patch);
    if (!ok) return NextResponse.json({ error: "Only drafts can be edited — cancel and duplicate instead" }, { status: 400 });
    await audit({ userId: user.id, action: "campaign.update", entity: "campaign", entityId: id, detail: { keys: Object.keys(patch) } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const ok = await deleteCampaign(id);
    if (!ok) return NextResponse.json({ error: "Only drafts and canceled campaigns can be deleted" }, { status: 400 });
    await audit({ userId: user.id, action: "campaign.delete", entity: "campaign", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] delete failed:" });
  }
}
