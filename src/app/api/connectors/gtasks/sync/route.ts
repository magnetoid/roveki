import { NextResponse } from "next/server";
import { requireUser, AuthError } from "@/lib/session";
import { syncUserTasks } from "@/lib/gtasks/sync";
import { setTasksSyncState } from "@/lib/gcal/accounts";
import { GTasksError } from "@/lib/gtasks/client";
import { backgroundOp } from "@/lib/observability/background-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Run the current user's Google Tasks two-way sync on demand. */
export async function POST() {
  let userId: number | null = null;
  try {
    const user = await requireUser();
    userId = user.id;
    const result = await syncUserTasks(user.id);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = err instanceof GTasksError ? err.status : 500;
    const message = err instanceof Error ? err.message : "sync failed";
    if (userId != null) await backgroundOp("gtasks persist tasksSyncError", () => setTasksSyncState(userId!, { tasksSyncError: message }));
    console.error("[gtasks/sync] failed:", err);
    return NextResponse.json({ error: message }, { status });
  }
}
