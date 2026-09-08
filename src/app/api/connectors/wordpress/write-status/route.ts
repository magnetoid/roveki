import { NextRequest, NextResponse } from "next/server";
import { requireSiteKey } from "@/lib/connectors/site-key";
import { isWpWriteEnabled } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * Real-time store-write kill-switch (ADR 0026). The plugin consults this before
 * every create-order, so the CRM — not a stored plugin flag — is the live
 * authority: an admin toggling "Enable write" off blocks store writes on the very
 * next attempt, even for a correctly-signed request that bypasses the app's own
 * send path. Site-key authenticated (called from the WP server, not a session);
 * returns only the boolean, which is not sensitive.
 */
export async function GET(req: NextRequest) {
  const auth = await requireSiteKey(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ write_enabled: await isWpWriteEnabled() });
}
