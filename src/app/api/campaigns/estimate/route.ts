import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { estimateAudience, getCampaign, nonOpenerKeys, countSuppressed } from "@/lib/campaigns/store";
import { CAMPAIGN_CHANNELS, type CampaignChannel } from "@/lib/campaigns/types";

export const dynamic = "force-dynamic";

/** ?segmentId=&channel= → { total, reachable, suppressed } for the composer's
 * live estimate — `suppressed` counts, within the reachable, the contacts the
 * consent MIRROR would skip today (see estimateAudience: never a live Omnisend
 * read, and never authoritative — the send-time gate is).
 * ?source={campaignId} → the non-openers resend audience of a finished email
 * campaign ({ total: recipients sent, reachable: non-openers }). */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const url = new URL(req.url);

    const sourceId = Number(url.searchParams.get("source"));
    if (sourceId) {
      const source = await getCampaign(sourceId);
      if (!source) return NextResponse.json({ error: "campaign not found" }, { status: 404 });
      const keys = await nonOpenerKeys(sourceId);
      // A resend is email by construction (it is keyed off email opens), so the
      // suppression read uses the email rules.
      const suppressed = await countSuppressed(keys, "email");
      return NextResponse.json({ total: source.sentCount, reachable: keys.length, suppressed });
    }

    const segmentId = Number(url.searchParams.get("segmentId"));
    const channel = url.searchParams.get("channel") as CampaignChannel;
    if (!segmentId || !CAMPAIGN_CHANNELS.includes(channel)) {
      return NextResponse.json({ error: "segmentId and channel are required" }, { status: 400 });
    }
    const estimate = await estimateAudience(segmentId, channel);
    if (!estimate) return NextResponse.json({ error: "segment not found" }, { status: 404 });
    return NextResponse.json(estimate);
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] estimate failed:" });
  }
}
