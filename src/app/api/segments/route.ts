import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listSegments, createSegment } from "@/lib/segments/service";
import { criteriaSchema } from "@/lib/segments/schema";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1, "name and criteria are required"),
  description: z.string().optional(),
  category: z.string().optional(),
  mode: z.enum(["dynamic", "manual"]).optional(),
  // Optional: a manual segment has no rules (createSegment supplies an empty one).
  criteria: criteriaSchema.optional(),
});

export async function GET() {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  return NextResponse.json({ segments: await listSegments() });
}

export async function POST(req: NextRequest) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const parsed = await parseBody(req, createSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const segment = await createSegment({
      ...parsed.data,
      criteria: parsed.data.criteria ?? { match: "all", conditions: [] },
    });
    return NextResponse.json({ segment });
  } catch (err) {
    return handleApiError(err, { tag: "[segments] POST failed:" });
  }
}
