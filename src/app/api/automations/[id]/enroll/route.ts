import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { manualEnroll } from "@/lib/automation/store";
import type { SegmentCriteria } from "@/lib/segments/types";

export const dynamic = "force-dynamic";

const enrollSchema = z
  .object({
    customerKeys: z.custom<string[]>().optional(), // manualEnroll handles bad shapes
    segmentId: z.custom<number>().optional(),
    criteria: z.custom<SegmentCriteria>().optional(),
  })
  .passthrough();

/** Manually enroll customers into an automation (by keys, a segment, or criteria). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const parsed = await parseBody(req, enrollSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const enrolled = await manualEnroll(id, b);
    await audit({ userId: user.id, action: "automation.enroll", entity: "automation", entityId: id, detail: { enrolled } });
    return NextResponse.json({ ok: true, enrolled });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] enroll failed:" });
  }
}
