import { NextResponse } from "next/server";
import { z } from "zod";
import { setOmnisendWriteEnabled } from "@/lib/settings";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const writeToggleSchema = z
  .object({ enabled: z.unknown().optional() }) // route checks === true
  .passthrough();

// Toggle the Omnisend write master switch. Admin-only + audited, because enabling
// write lets Roveki push tags/segments to Omnisend (it still never sends `channels`,
// so subscription/consent is never altered).
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, writeToggleSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const enabled = body.enabled === true;
    await setOmnisendWriteEnabled(enabled);
    await audit({
      userId: user.id,
      action: "settings.omnisend.write",
      entity: "settings",
      entityId: "omnisend",
      detail: { enabled },
    });
    return NextResponse.json({ ok: true, enabled });
  } catch (err) {
    return handleApiError(err);
  }
}
