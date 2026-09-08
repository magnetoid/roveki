import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { syncUserCalendar } from "@/lib/gcal/sync";
import { setSyncState } from "@/lib/gcal/accounts";
import { backgroundOp } from "@/lib/observability/background-error";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Run a two-way sync now for the signed-in user's connected calendar. */
export async function POST() {
  let userId: number | null = null;
  try {
    const user = await requireUser();
    userId = user.id;
    const result = await syncUserCalendar(user.id);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Sync failed";
    if (userId != null) await backgroundOp("gcal persist lastError", () => setSyncState(userId!, { lastError: msg }));
    return handleApiError(err, { tag: "[gcal/sync] failed:", message: "Sync failed" });
  }
}
