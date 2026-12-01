import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { canSeeCommerce } from "@/lib/roles";
import { isStoreOn } from "@/lib/plugins";
import { getRoleAccess } from "@/lib/settings";
import { storeActivityFeed } from "@/lib/analytics/pulse";
import { personalMailboxViewer } from "@/lib/email/accounts";

export const dynamic = "force-dynamic";

/** App-wide recent activity (orders, notes, tasks, messages) for the
 * notifications drawer. Scoped to the caller's mailbox visibility so private
 * per-user email previews never leak into a peer's feed. Order events are commerce
 * data, so they're omitted for commerce-blind roles (crm/support). */
export async function GET() {
  try {
    const user = await requireUser();
    // With the Online store off there are no order events to show, whatever the role.
    const canCommerce = (await isStoreOn()) && canSeeCommerce(user.role, await getRoleAccess());
    const items = await storeActivityFeed(30, personalMailboxViewer(user), canCommerce);
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err, { tag: "[api/activity] failed:" });
  }
}
