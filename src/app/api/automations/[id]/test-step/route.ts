import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getAutomation } from "@/lib/automation/store";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { renderTemplate } from "@/lib/messaging/templates";
import type { AutomationStep } from "@/lib/automation/types";

export const dynamic = "force-dynamic";

const testStepSchema = z
  .object({
    stepIndex: z.custom<number>().optional(), // route checks typeof === "number" itself
  })
  .passthrough();

/** Send a single send-message step to the signed-in user as an EMAIL test
 * (sales+), whatever the step's channel — mirrors the campaign test send.
 * Rendered with sample variables. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const parsed = await parseBody(req, testStepSchema);
    if (!parsed.ok) return parsed.response;
    const { stepIndex } = parsed.data;
    const automation = await getAutomation(id);
    if (!automation) return NextResponse.json({ error: "not found" }, { status: 404 });
    const steps = (automation.steps ?? []) as AutomationStep[];
    const step = typeof stepIndex === "number" ? steps[stepIndex] : undefined;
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

    await audit({ userId: user.id, action: "automation.test_step", entity: "automation", entityId: id, detail: { stepIndex } });
    return NextResponse.json({ ok: true, to: user.email });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] test-step failed:" });
  }
}
