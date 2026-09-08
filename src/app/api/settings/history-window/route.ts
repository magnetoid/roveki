import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { setSyncHistoryMonths } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const historyWindowSchema = z
  .object({ months: z.unknown().optional() }) // route coerces via Number(...) + integer check
  .passthrough();

/** Set the order-history window (months of history the full sync pulls; 0 = all).
 *  Admin-only + audited. The next Full sync + rebuild uses the new window. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, historyWindowSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const n = Number(body.months);
    if (!Number.isInteger(n) || n < 0 || n > 600) {
      return NextResponse.json(
        { error: "Enter a whole number of months (0 = all history; max 600)." },
        { status: 400 },
      );
    }
    await setSyncHistoryMonths(n);
    await audit({
      userId: user.id,
      action: "settings.sync_history_months",
      entity: "settings",
      entityId: "sync",
      detail: { months: n },
    });
    return NextResponse.json({ ok: true, months: n });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/history-window] POST failed:" });
  }
}
