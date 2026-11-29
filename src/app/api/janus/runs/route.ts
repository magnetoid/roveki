import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { startRoutine } from "@/lib/janus/client";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const schema = z.object({ routine: z.string().min(1).max(60) });

/** "Run now": a person asks Janus to do one of its routines. Manager and up.
 * Every run is paid model time, so it is rate-limited per person. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const limited = await aiRateLimit(user.id, "janus-run", 6);
    if (limited) return limited;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const r = await startRoutine(parsed.data.routine, { trigger: "manual", triggeredBy: user.id });
    await audit({ userId: user.id, action: "janus.run", entity: "agent_run", detail: { routine: parsed.data.routine, ok: r.ok } });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[janus] run failed:" });
  }
}
