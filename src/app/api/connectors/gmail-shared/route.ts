import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { getSharedGoogleMailbox, clearSharedGoogleMailbox } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Whether the shared company inbox is connected via Google, and to which
 * address. Admin-only (the shared inbox is org-wide). Never returns the token. */
export async function GET() {
  try {
    const user = await requireUser();
    if (user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const box = await getSharedGoogleMailbox();
    return NextResponse.json({ connected: box != null, email: box?.email ?? null });
  } catch (err) {
    return handleApiError(err, { tag: "[gmail-shared] status failed:" });
  }
}

/** Disconnect the shared-inbox Google connection (clears the stored token). The
 * shared inbox then falls back to any manual IMAP/SMTP config. Admin-only. */
export async function DELETE() {
  try {
    const user = await requireUser();
    if (user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    await clearSharedGoogleMailbox();
    await audit({ userId: user.id, action: "connector.gmail_shared.disconnect", entity: "connector", entityId: user.id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[gmail-shared] disconnect failed:" });
  }
}
