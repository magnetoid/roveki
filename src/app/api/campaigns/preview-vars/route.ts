import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { buildTemplateVars } from "@/lib/automation/engine";

export const dynamic = "force-dynamic";

/** Personalization vars for one contact, so the builder can preview a campaign
 * with a REAL recipient's data (same buildTemplateVars the send path uses).
 * sales+; read-only. */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;

    const key = (new URL(req.url).searchParams.get("customerKey") ?? "").trim();
    if (!key) return NextResponse.json({ error: "customerKey required" }, { status: 400 });

    const vars = await buildTemplateVars(key);
    return NextResponse.json({ vars });
  } catch (err) {
    return handleApiError(err, { tag: "[api/campaigns/preview-vars] failed:" });
  }
}
