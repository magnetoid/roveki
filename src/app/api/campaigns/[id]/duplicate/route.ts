import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { duplicateCampaign } from "@/lib/campaigns/store";

export const dynamic = "force-dynamic";

const duplicateSchema = z
  .object({ resend: z.unknown().optional() }) // route checks === true
  .passthrough();

/** Copy a campaign into a new draft and hand back its id so the client can open
 * the full-screen builder. `{ resend: true }` makes a non-openers resend of a
 * finished email campaign (audience locked). sales+ (same as create). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;

    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const parsed = await parseBody(req, duplicateSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const result = await duplicateCampaign(id, user.id, { resend: body.resend === true });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });

    await audit({
      userId: user.id,
      action: "campaign.duplicate",
      entity: "campaign",
      entityId: String(result.id),
      detail: { from: id, resend: body.resend === true },
    });
    return NextResponse.json({ ok: true, id: result.id });
  } catch (err) {
    return handleApiError(err, { tag: "[api/campaigns/duplicate] failed:" });
  }
}
