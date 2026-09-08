import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { runDueAutomations } from "@/lib/automation/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** On-demand engine run (admin) — useful for testing without waiting for the cron. */
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const result = await runDueAutomations();
    await audit({ userId: user.id, action: "automation.run", entity: "automation", detail: result });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] run failed:" });
  }
}
