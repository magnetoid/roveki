import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { setSimulationMode, isSimulationMode } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const simulationSchema = z
  .object({
    enabled: z.unknown().optional(), // route checks === true itself
  })
  .passthrough();

/** Toggle the global Simulation (developer) mode — blocks + simulates all outbound
 * sends. Super-admin only; audited. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, simulationSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const enabled = b.enabled === true;
    await setSimulationMode(enabled);
    await audit({
      userId: user.id,
      action: "admin.simulation.toggle",
      entity: "settings",
      entityId: "simulationMode",
      detail: { enabled },
    });
    return NextResponse.json({ ok: true, enabled });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/simulation] failed:" });
  }
}

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ enabled: await isSimulationMode() });
  } catch (err) {
    return handleApiError(err);
  }
}
