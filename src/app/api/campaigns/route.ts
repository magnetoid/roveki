import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { listCampaigns, createCampaign, getCampaign, validateDraft, validateAbTest, type CampaignInput } from "@/lib/campaigns/store";

export const dynamic = "force-dynamic";

// Exact permissive twin of the old `as Partial<CampaignInput>` cast — the
// route's own validateDraft/validateAbTest checks stay the source of truth.
const campaignDraftSchema = z.custom<Partial<CampaignInput>>();

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    return NextResponse.json({ campaigns: await listCampaigns() });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] list failed:" });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, campaignDraftSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const err = validateDraft(b);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const abErr = validateAbTest(b.channel!, b.abTest);
    if (abErr) return NextResponse.json({ error: abErr }, { status: 400 });
    if (b.audienceKind === "non_openers") {
      if (b.channel !== "email") return NextResponse.json({ error: "Resend-to-non-openers is email-only" }, { status: 400 });
      const source = b.sourceCampaignId ? await getCampaign(b.sourceCampaignId) : null;
      if (!source || source.channel !== "email" || !["sent", "partial"].includes(source.status)) {
        return NextResponse.json({ error: "Resend needs a finished email campaign as its source" }, { status: 400 });
      }
    }
    const id = await createCampaign(
      {
        name: b.name!.trim(),
        channel: b.channel!,
        segmentId: b.segmentId ?? null,
        templateId: b.templateId ?? null,
        subject: b.subject ?? null,
        body: b.body ?? "",
        abTest: b.abTest ?? null,
        audienceKind: b.audienceKind ?? "segment",
        sourceCampaignId: b.sourceCampaignId ?? null,
      },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "campaign.create",
      entity: "campaign",
      entityId: id,
      detail: { name: b.name, channel: b.channel, audienceKind: b.audienceKind ?? "segment", abTest: Boolean(b.abTest?.enabled) },
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] create failed:" });
  }
}
