import { NextRequest, NextResponse } from "next/server";
import { runAutoTasks } from "@/lib/crm/auto-tasks";
import { secretsMatch } from "@/lib/auth/auth";
import { handleApiError } from "@/lib/net/api-error";
import { withHeartbeat } from "@/lib/observability/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Daily auto-task agent. Vercel sends `Authorization: Bearer <CRON_SECRET>`. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // These endpoints are on the public allowlist; without a secret in
  // production anyone could trigger them, so refuse instead of running open.
  if (!secret && (process.env.NODE_ENV === "production" || process.env.VERCEL)) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (secret && !secretsMatch(req.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    // No limit override: the cap is the point of the worklist, and it belongs
    // next to the algorithm that enforces it, not in a caller. Passing 200 here
    // is how this job came to hold 6,206 open tasks.
    const result = await withHeartbeat("/api/cron/auto-tasks", () => runAutoTasks());
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[cron/auto-tasks] failed:" });
  }
}
