import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { getAutomation } from "@/lib/automation/store";
import { runSimulation } from "@/lib/automation/simulate";

export const dynamic = "force-dynamic";

const testRunSchema = z
  .object({
    customerKey: z.custom<string>().optional(), // route hand-validates ?.trim() below
  })
  .passthrough();

/** Dry-run one contact through the automation (sales+). Writes NOTHING — no
 * sends, no tags, no tasks, no enrollment. Returns a step-by-step trace. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const parsed = await parseBody(req, testRunSchema);
    if (!parsed.ok) return parsed.response;
    const { customerKey } = parsed.data;
    if (!customerKey?.trim()) return NextResponse.json({ error: "Pick a contact to test with" }, { status: 400 });
    const automation = await getAutomation(id);
    if (!automation) return NextResponse.json({ error: "not found" }, { status: 404 });
    const result = await runSimulation(automation, customerKey.trim());
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[automations] test-run failed:" });
  }
}
