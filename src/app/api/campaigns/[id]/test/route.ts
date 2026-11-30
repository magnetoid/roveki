import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getCampaign } from "@/lib/campaigns/store";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { renderTemplate } from "@/lib/messaging/templates";
import { createBookRenderer } from "@/lib/dynamic-newsletters/context";

export const dynamic = "force-dynamic";

/** Test send — always an EMAIL to the signed-in user (their own address only),
 * whatever the campaign channel, so SMS/WhatsApp copy can be checked without
 * texting anyone. Rendered with sample variables. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const campaign = await getCampaign(id);
    if (!campaign) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!user.email) return NextResponse.json({ error: "Your account has no email address" }, { status: 400 });
    if (!(await isEmailConfigured())) {
      return NextResponse.json({ error: "Email sending is not configured (Settings → Connectors)" }, { status: 400 });
    }

    // A books block shows the first picks, as a reader with no orders gets them.
    const vars = { name: "Sarah", clinic: "The Skin Clinic", product: "", ...(await createBookRenderer(campaign)(null)) };
    const subject = renderTemplate(campaign.subject || campaign.name, vars);
    const body = renderTemplate(campaign.body, vars);
    const res = await sendEmail(user.email, `[Test] ${subject}`, body);
    if (!res.ok) return NextResponse.json({ error: res.error ?? "send failed" }, { status: 502 });

    await audit({ userId: user.id, action: "campaign.test", entity: "campaign", entityId: id });
    return NextResponse.json({ ok: true, to: user.email });
  } catch (err) {
    return handleApiError(err, { tag: "[campaigns] test send failed:" });
  }
}
