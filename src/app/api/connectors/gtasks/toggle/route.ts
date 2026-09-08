import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getGcalAccount, setTasksSync, hasTasksScope } from "@/lib/gcal/accounts";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const toggleSchema = z
  .object({
    enabled: z.unknown().optional(), // route coerces via Boolean(b.enabled)
  })
  .passthrough();

/** Turn the current user's Google Tasks sync on/off. Enabling requires a connection
 * that has the Tasks scope — older calendar-only connections must reconnect first. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, toggleSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const enabled = Boolean(b.enabled);

    const account = await getGcalAccount(user.id);
    if (!account || !account.active) {
      return NextResponse.json({ error: "Connect Google first." }, { status: 400 });
    }
    if (enabled && !hasTasksScope(account)) {
      return NextResponse.json({ error: "Reconnect Google to grant Tasks access.", needsReconnect: true }, { status: 409 });
    }

    await setTasksSync(user.id, enabled);
    await audit({ userId: user.id, action: "gtasks.toggle", entity: "gtasks", entityId: user.id, detail: { enabled } });
    return NextResponse.json({ ok: true, enabled });
  } catch (err) {
    return handleApiError(err, { tag: "[gtasks/toggle] failed:" });
  }
}
