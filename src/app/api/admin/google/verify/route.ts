import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { getGoogleCalendarConfig, setGoogleOAuthVerifiedAt } from "@/lib/settings";
import { verifyOAuthApp } from "@/lib/gcal/client";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/**
 * Admin: probe the stored Google OAuth client id/secret against Google's token
 * endpoint and record whether it works. This "verified" flag — not mere presence
 * of the credentials — gates the per-user "Connect Google" button.
 */
export async function POST() {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const cfg = await getGoogleCalendarConfig();
    if (!cfg.clientId || !cfg.clientSecret) {
      await setGoogleOAuthVerifiedAt(null);
      return NextResponse.json({ ok: false, error: "Set the client ID and secret first." }, { status: 400 });
    }
    const result = await verifyOAuthApp({ clientId: cfg.clientId, clientSecret: cfg.clientSecret });
    await setGoogleOAuthVerifiedAt(result.ok ? new Date().toISOString() : null);
    await audit({ userId: admin.id, action: "google.verify", entity: "settings", detail: { ok: result.ok } });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[api/admin/google/verify] failed:" });
  }
}
