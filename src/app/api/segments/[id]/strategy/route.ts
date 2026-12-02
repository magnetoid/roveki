import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { getSegmentStrategy } from "@/lib/segments/strategy";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pure laxness mirror of the old cast — the route checks `b.refresh === true`.
const strategySchema = z
  .object({
    refresh: z.custom<boolean>().optional(), // route checks `b.refresh === true`
  })
  .passthrough();

/** AI strategy for one segment, grounded in its live criteria + member profile.
 * Body: { refresh?: boolean }. Cached server-side; only an explicit refresh
 * forces a model call, so that's the only path that's metered. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    // Rules and strategies are built from store data: nothing to generate while the store is off.
    const off = await guardPlugin("store");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const parsed = await parseBody(req, strategySchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (b.refresh === true) {
      const limited = await aiRateLimit(user.id, "segment-strategy", 10);
      if (limited) return limited;
    }
    const strategy = await getSegmentStrategy(id, { refresh: b.refresh === true });
    if (!strategy) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(strategy);
  } catch (err) {
    return handleApiError(err, { tag: "[segments/strategy] failed:" });
  }
}
