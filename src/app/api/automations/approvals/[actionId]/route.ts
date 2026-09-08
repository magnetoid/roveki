import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { approveAction, editAction, skipAction } from "@/lib/automation/store";

export const dynamic = "force-dynamic";

const approvalOpSchema = z
  .object({
    op: z.custom<string>().optional(), // route switches on === "edit" | "skip" | "approve"
    subject: z.custom<string>().optional(), // editAction handles bad values
    body: z.custom<string>().optional(),
  })
  .passthrough();

/** Approve / edit / skip a pending automation send. */
export async function POST(req: Request, { params }: { params: Promise<{ actionId: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const actionId = Number((await params).actionId);
    const parsed = await parseBody(req, approvalOpSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    if (b.op === "edit") {
      const res = await editAction(actionId, { subject: b.subject, body: b.body });
      return res.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: res.error }, { status: 400 });
    }
    if (b.op === "skip") {
      const res = await skipAction(actionId, user.id);
      await audit({ userId: user.id, action: "automation.skip", entity: "automation_action", entityId: actionId });
      return res.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: res.error }, { status: 400 });
    }
    if (b.op === "approve") {
      const res = await approveAction(actionId, user.id);
      await audit({ userId: user.id, action: "automation.approve", entity: "automation_action", entityId: actionId, detail: { ok: res.ok } });
      return res.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ error: "Unknown op (approve | edit | skip)." }, { status: 400 });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] approval op failed:" });
  }
}
