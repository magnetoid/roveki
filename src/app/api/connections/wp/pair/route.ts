import { NextResponse } from "next/server";
import { clearWordpressPushSecret, openWordpressPairingWindow } from "@/lib/settings";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Open a time-boxed WordPress pairing window (ADR 0026 hardening). Admin-only +
// audited. Clears any existing push secret first, so this rotates on a re-pair;
// the plugin picks up a freshly-minted secret on its next health handshake WHILE
// the window is open. Outside the window the secret is never handed out — a
// public-site-key holder can't grab the write-capable secret at will.
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    await clearWordpressPushSecret();
    const { until } = await openWordpressPairingWindow();
    await audit({
      userId: user.id,
      action: "settings.wp.pair",
      entity: "settings",
      entityId: "wordpress",
      detail: { windowOpenUntil: until },
    });
    return NextResponse.json({ ok: true, windowOpenUntil: until });
  } catch (err) {
    return handleApiError(err);
  }
}
