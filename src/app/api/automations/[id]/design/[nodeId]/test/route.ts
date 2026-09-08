import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getAutomation } from "@/lib/automation/store";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { renderTemplate } from "@/lib/messaging/templates";

export const dynamic = "force-dynamic";

/** The designer's "Send test" for an automation step, keyed by canvas nodeId
 * (the designer POSTs with no body and expects {ok, to} — the stepIndex-based
 * test-step route can't serve it). Always emails the signed-in user. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; nodeId: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const p = await params;
    const id = Number(p.id);
    const nodeId = decodeURIComponent(p.nodeId);
    const automation = await getAutomation(id);
    if (!automation) return NextResponse.json({ error: "not found" }, { status: 404 });
    const step = automation.canvas?.nodes.find((n) => n.id === nodeId)?.step;
    if (!step || step.kind !== "send_message") return NextResponse.json({ error: "Not a message step" }, { status: 400 });
    if (!user.email) return NextResponse.json({ error: "Your account has no email address" }, { status: 400 });
    if (!(await isEmailConfigured())) {
      return NextResponse.json({ error: "Email sending is not configured (Settings → Connectors)" }, { status: 400 });
    }

    const vars = { name: "Sarah", clinic: "The Skin Clinic", product: "" };
    const subject = renderTemplate(step.subject || "A note from us", vars);
    const body = renderTemplate(step.body, vars);
    const res = await sendEmail(user.email, `[Test] ${subject}`, body);
    if (!res.ok) return NextResponse.json({ error: res.error ?? "send failed" }, { status: 502 });

    await audit({ userId: user.id, action: "automation.test_step", entity: "automation", entityId: id, detail: { nodeId } });
    return NextResponse.json({ ok: true, to: user.email });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] step design test failed:" });
  }
}
