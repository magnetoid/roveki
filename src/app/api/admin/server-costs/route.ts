import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getServiceCosts, setServiceCosts } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const serverCostsSchema = z
  .object({
    costs: z.custom<Record<string, unknown>>().optional(), // route hand-validates shape below
  })
  .passthrough();

/** Save the per-service monthly cost estimates (Super Admin → Server & app). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, serverCostsSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!b.costs || typeof b.costs !== "object" || Array.isArray(b.costs)) {
      return NextResponse.json({ error: "bad payload" }, { status: 400 });
    }
    // Allow-list shape: string id → non-negative finite number; zero clears.
    const costs: Record<string, number> = {};
    for (const [id, raw] of Object.entries(b.costs)) {
      if (!/^[a-z][a-z0-9-]{0,40}$/.test(id)) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) costs[id] = Math.round(n * 100) / 100;
    }
    await setServiceCosts(costs);
    await audit({ userId: user.id, action: "settings.update", entity: "server_costs", detail: { services: Object.keys(costs).length } });
    return NextResponse.json({ ok: true, costs: await getServiceCosts() });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/server-costs] failed:" });
  }
}
