import { NextRequest, NextResponse } from "next/server";
import { materializeSegment } from "@/lib/segments/service";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const n = Number((await ctx.params).id);
  if (!Number.isInteger(n) || n <= 0) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }
  try {
    const count = await materializeSegment(n);
    return NextResponse.json({ count });
  } catch (err) {
    return handleApiError(err, { tag: "[segments/[id]/materialize] POST failed:" });
  }
}
