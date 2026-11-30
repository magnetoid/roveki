import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { unmergeContact, MergeError } from "@/lib/crm/merge";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const unmergeSchema = z
  .object({ oldKey: z.unknown().optional() }) // route coerces via String(b.oldKey ?? "")
  .passthrough();

/**
 * POST /api/customers/unmerge — undo a recorded merge (admin/manager).
 * Body: { oldKey }. Deletes the alias row and triggers a recompute so the
 * identities' store data splits apart again. Durable app data moved during
 * the merge stays on the winner (one-way) — the UI says so before confirming.
 * Audited as "contact.unmerge" inside unmergeContact.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const off = await guardPlugin("dedup");
    if (off) return off;
    const parsed = await parseBody(req, unmergeSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    await unmergeContact(String(b.oldKey ?? ""), user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof MergeError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err, { tag: "[customers/unmerge] failed:" });
  }
}
