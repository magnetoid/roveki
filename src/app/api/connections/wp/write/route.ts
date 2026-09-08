import { NextResponse } from "next/server";
import { z } from "zod";
import { setWpWriteEnabled } from "@/lib/settings";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const writeToggleSchema = z
  .object({ enabled: z.unknown().optional() }) // route checks === true
  .passthrough();

// Toggle the WooCommerce write master switch (ADR 0026). Admin-only + audited,
// because enabling it lets staff create real (pending) orders in the live store
// via the signed WP action channel. Off by default; nothing but a pending,
// unpaid order can ever be created, and only for real catalogue products.
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, writeToggleSchema);
    if (!parsed.ok) return parsed.response;
    const enabled = parsed.data.enabled === true;
    await setWpWriteEnabled(enabled);
    await audit({
      userId: user.id,
      action: "settings.wp.write",
      entity: "settings",
      entityId: "wordpress",
      detail: { enabled },
    });
    return NextResponse.json({ ok: true, enabled });
  } catch (err) {
    return handleApiError(err);
  }
}
