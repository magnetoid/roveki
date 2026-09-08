import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewCount } from "@/lib/segments/service";
import type { SegmentCriteria } from "@/lib/segments/types";
import { parseBody } from "@/lib/net/parse-body";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";

export const dynamic = "force-dynamic";

const previewSchema = z
  .object({
    // Deliberately loose — previewCount's own error becomes the 400 below,
    // exactly as before.
    criteria: z.custom<SegmentCriteria>().optional(),
  })
  .passthrough();

export async function POST(req: NextRequest) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const parsed = await parseBody(req, previewSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (!body.criteria) return NextResponse.json({ error: "criteria required" }, { status: 400 });
  try {
    const count = await previewCount(body.criteria);
    return NextResponse.json({ count });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "preview failed" },
      { status: 400 },
    );
  }
}
