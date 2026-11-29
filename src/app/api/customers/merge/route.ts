import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { mergeContacts, MergeError } from "@/lib/crm/merge";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const mergeSchema = z
  .object({
    loserKey: z.unknown().optional(), // route coerces via String(b.loserKey ?? "")
    winnerKey: z.unknown().optional(),
  })
  .passthrough();

/**
 * POST /api/customers/merge — merge one contact into another (admin/manager).
 * Body: { loserKey, winnerKey }. Persists across store syncs: the recorded
 * customer_aliases row keeps folding the merged identity's orders/billing into
 * the winner on every rebuild. Audited as "contact.merge" inside mergeContacts.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const off = await guardPlugin("dedup");
    if (off) return off;
    const parsed = await parseBody(req, mergeSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const result = await mergeContacts(String(b.loserKey ?? ""), String(b.winnerKey ?? ""), user.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof MergeError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err, { tag: "[customers/merge] failed:" });
  }
}
