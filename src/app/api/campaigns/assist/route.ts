import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { suggestSubjects, draftEmailBody, type SubjectMode } from "@/lib/campaigns/assist";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const assistSchema = z
  .object({
    kind: z.unknown().optional(), // route checks === "subjects" / === "body"
    campaignId: z.number().optional(),
    campaignName: z.string().optional(),
    currentSubject: z.string().optional(),
    audienceName: z.string().optional(),
    bodyText: z.string().optional(),
    mode: z.custom<SubjectMode>().optional(), // route falls back to "fresh" itself
    prompt: z.string().optional(),
  })
  .passthrough();

/** AI copy assist for the campaign wizard: subject ideas or a first body
 * draft. Rate-limited per user; hidden entirely when AI isn't configured. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a model under Settings → AI." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "campaign-assist", 30);
    if (limited) return limited;

    const parsed = await parseBody(req, assistSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const campaignName = (body.campaignName ?? "").slice(0, 200) || "Campaign";

    if (body.kind === "subjects") {
      const subjects = await suggestSubjects({
        campaignName,
        currentSubject: body.currentSubject?.slice(0, 200),
        audienceName: body.audienceName?.slice(0, 200),
        bodyText: body.bodyText?.slice(0, 2000),
        mode: body.mode === "ab" || body.mode === "resend" ? body.mode : "fresh",
      });
      await audit({ userId: user.id, action: "campaign.ai_assist", entity: "campaign", entityId: body.campaignId ?? 0, detail: { kind: "subjects" } });
      return NextResponse.json({ subjects });
    }

    if (body.kind === "body") {
      if (!body.prompt?.trim()) return NextResponse.json({ error: "Describe what the email should say." }, { status: 400 });
      const draft = await draftEmailBody({
        prompt: body.prompt,
        campaignName,
        audienceName: body.audienceName?.slice(0, 200),
      });
      await audit({ userId: user.id, action: "campaign.ai_assist", entity: "campaign", entityId: body.campaignId ?? 0, detail: { kind: "body" } });
      return NextResponse.json(draft);
    }

    return NextResponse.json({ error: "Unknown assist kind" }, { status: 400 });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] ai assist failed:" });
  }
}
