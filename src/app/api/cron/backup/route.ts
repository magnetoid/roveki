import { NextRequest, NextResponse } from "next/server";
import { runDueBackup } from "@/lib/backup/core";
import { runBlobBackupIfDue } from "@/lib/backup/blob";
import { secretsMatch } from "@/lib/auth/auth";
import { handleApiError } from "@/lib/net/api-error";
import { withHeartbeat } from "@/lib/observability/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Held back from the DB dump for the Vercel Blob file copy that follows it. */
const BLOB_RESERVE_MS = 45_000;

/** Hourly Vercel Cron (see vercel.json): takes an INCREMENTAL backup when
 * something changed since the last run (skipped otherwise, so Drive isn't
 * littered with empty archives), and a weekly FULL. Uploads to Google Drive.
 * Auth mirrors /api/cron. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret && (process.env.NODE_ENV === "production" || process.env.VERCEL)) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (secret && !secretsMatch(req.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const startedAt = Date.now();
    const { r, blob } = await withHeartbeat("/api/cron/backup", async () => {
      // Budgeted against this invocation's own clock, with room left for the blob
      // copy behind it. The dump keyset-pages every table over neon-http with no
      // natural bound, and a platform kill here is silent — it leaves a run stuck
      // at 'running' and nothing uploaded. On expiry the archive is abandoned
      // rather than truncated: a partial archive that looks complete restores as
      // data loss, which is worse than no backup at all.
      const r = await runDueBackup({ budgetMs: Math.max(0, maxDuration * 1000 - (Date.now() - startedAt) - BLOB_RESERVE_MS) });
      // Document FILES live in Vercel Blob, not in the DB archive — copy them to
      // Drive ~weekly. Best-effort and isolated: a slow or failed blob copy must
      // never fail the DB backup that just succeeded.
      const blob = await runBlobBackupIfDue().catch((e) => {
        console.error("[cron/backup] blob backup failed:", e);
        return null;
      });
      return { r, blob };
    });
    return NextResponse.json({
      ok: true,
      backup: r ? { runId: r.runId, sizeBytes: r.sizeBytes } : "nothing due / no changes",
      blobs: blob ? { status: blob.status, fileCount: blob.fileCount } : "not due",
    });
  } catch (err) {
    return handleApiError(err, { tag: "[cron/backup] failed:" });
  }
}
