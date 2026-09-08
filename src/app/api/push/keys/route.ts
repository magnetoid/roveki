import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { generateVapidKeys } from "@/lib/push";
import { saveCredentials, getPushConfig } from "@/lib/settings";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route reads `!body.force` / `Boolean(body.force)`.
const keysSchema = z
  .object({
    force: z.unknown().optional(), // route reads `!body.force` / `Boolean(body.force)`
  })
  .passthrough();

/** Generate + store a VAPID keypair. Admin only. Refuses to overwrite existing
 * keys unless `force` is passed (regenerating invalidates every subscription). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, keysSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const existing = await getPushConfig();
    if (existing.configured && !body.force) {
      return NextResponse.json({ error: "VAPID keys already exist. Pass force to regenerate." }, { status: 409 });
    }
    const { publicKey, privateKey } = generateVapidKeys();
    await saveCredentials({ vapidPublicKey: publicKey, vapidPrivateKey: privateKey });
    await audit({ userId: user.id, action: "push.keys.generate", entity: "settings", entityId: "vapid", detail: { regenerated: Boolean(body.force) } });
    return NextResponse.json({ ok: true, publicKey });
  } catch (err) {
    return handleApiError(err, { tag: "[push/keys] POST failed:" });
  }
}
