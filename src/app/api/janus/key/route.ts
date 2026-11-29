import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { generateJanusKey, revokeJanusKey } from "@/lib/janus/key";

export const dynamic = "force-dynamic";

/** Generate Janus's key. The response is the ONLY time the key is shown: only
 * its hash is stored. Generating again replaces it. Admin only. */
export async function POST() {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const key = await generateJanusKey();
    await audit({ userId: admin.id, action: "janus.key.generate", entity: "settings" });
    return NextResponse.json({ ok: true, key });
  } catch (err) {
    return handleApiError(err, { tag: "[janus] key generate failed:" });
  }
}

/** Revoke it: Janus's door shuts until a new key is generated and given to it. */
export async function DELETE() {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    await revokeJanusKey();
    await audit({ userId: admin.id, action: "janus.key.revoke", entity: "settings" });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[janus] key revoke failed:" });
  }
}
