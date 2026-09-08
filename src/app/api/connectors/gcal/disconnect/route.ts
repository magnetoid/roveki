import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { emailAccounts } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { deleteGcalAccount } from "@/lib/gcal/accounts";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Disconnect the signed-in user's Google connection (removes stored tokens).
 * Calendar, Tasks and Gmail share ONE Google grant/row, so deleting it would
 * leave any connected Gmail mailbox unable to mint tokens (silently broken).
 * Deactivate that mailbox in the same step and report it back so the UI can say
 * Gmail was disconnected too. */
export async function POST() {
  try {
    const user = await requireUser();
    const db = await getDb();
    // Deactivate the dependent Google (XOAUTH2) mailbox first — its access comes
    // from the calendar row we're about to delete.
    const deactivated = await db
      .update(emailAccounts)
      .set({ active: false, lastError: "Google was disconnected.", updatedAt: new Date() })
      .where(and(eq(emailAccounts.ownerUserId, user.id), eq(emailAccounts.provider, "google")))
      .returning({ id: emailAccounts.id });
    await deleteGcalAccount(user.id);
    const gmailDisconnected = deactivated.length > 0;
    await audit({ userId: user.id, action: "gcal.disconnect", entity: "gcal", entityId: user.id, detail: { gmailDisconnected } });
    return NextResponse.json({ ok: true, gmailDisconnected });
  } catch (err) {
    return handleApiError(err, { tag: "[gcal/disconnect] failed:" });
  }
}
