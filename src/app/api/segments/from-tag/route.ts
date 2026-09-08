import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { createSegment } from "@/lib/segments/service";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route coerces via `String(b.tag ?? "")`.
const fromTagSchema = z
  .object({
    tag: z.unknown().optional(), // route coerces via `String(b.tag ?? "")`
  })
  .passthrough();

/** Create a segment whose membership is "customers manually tagged X", so it
 * flows through the existing Omnisend push (tags + properties). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const parsed = await parseBody(req, fromTagSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const tag = String(b.tag ?? "").trim();
    if (!tag) return NextResponse.json({ error: "Tag is required." }, { status: 400 });

    const seg = await createSegment({
      name: `Tag: ${tag}`,
      description: `Customers manually tagged “${tag}”. Enable push to target them in Omnisend.`,
      category: "tag",
      criteria: { match: "all", conditions: [{ field: "hasTag", op: "eq", tag }] },
    });

    await audit({
      userId: user.id,
      action: "segment.create_from_tag",
      entity: "segment",
      entityId: seg.id,
      detail: { tag },
    });
    return NextResponse.json({ ok: true, id: seg.id });
  } catch (err) {
    return handleApiError(err, { tag: "[from-tag] failed:" });
  }
}
