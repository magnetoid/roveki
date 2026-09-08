import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { pushSegment } from "@/lib/omnisend/push";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

// Pure laxness mirror of the old cast — the route coerces via `!!body.dryRun`.
const pushSchema = z.object({ dryRun: z.unknown().optional() }).passthrough();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }
  const parsed = await parseBody(req, pushSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  try {
    const result = await pushSegment(id, { dryRun: !!body.dryRun, trigger: "manual" });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[segments/[id]/push] POST failed:" });
  }
}
