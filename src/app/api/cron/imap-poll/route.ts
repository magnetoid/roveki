import { NextRequest, NextResponse } from "next/server";
import { pollAllMailboxes } from "@/lib/messaging/imap";
import { secretsMatch } from "@/lib/auth/auth";
import { handleApiError } from "@/lib/net/api-error";
import { withHeartbeat } from "@/lib/observability/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Pulls unseen email from the configured IMAP inbox into the unified inbox.
 * Vercel sends `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set. */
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
    // The heartbeat is what finally makes this job observable. Its liveness used
    // to be inferred from the newest inbound email, so a mailbox that was simply
    // quiet and a poller that had been dead for a week rendered identically.
    // A skip (a prior tick still running, or no mailbox configured) still counts
    // as a healthy beat — the job ran and correctly decided to do nothing.
    const result = await withHeartbeat("/api/cron/imap-poll", () => pollAllMailboxes({ max: 80 }));
    if (result.skipped) {
      // Another poll from a prior tick is still running — back off, don't overlap.
      return NextResponse.json({ ok: true, skipped: result.skipped });
    }
    if (result.mailboxes === 0) {
      return NextResponse.json({ ok: true, skipped: "no mailbox configured" });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[cron/imap-poll] failed:" });
  }
}
