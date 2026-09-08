import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { driveConfigured, DriveError } from "@/lib/backup/drive";
import { BackupError } from "@/lib/backup/core";
import { runCodeBackup, getCodeBackupRuns, isCodeBackupAvailable } from "@/lib/backup/code";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
// Reading the source tree + gzip + Drive upload takes a moment.
export const maxDuration = 300;

/** List code-backup runs (admin). */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const [configured, runs] = await Promise.all([driveConfigured(), getCodeBackupRuns()]);
    return NextResponse.json({ configured, available: isCodeBackupAvailable(), runs });
  } catch (err) {
    return handleApiError(err, { tag: "[backups/code] list failed:" });
  }
}

/** Archive the app's own source and upload it to Drive (admin). */
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const run = await runCodeBackup(user.id);
    await audit({
      userId: user.id,
      action: "backup.code.run",
      entity: "backup",
      entityId: run.id,
      detail: { sizeBytes: run.sizeBytes, fileCount: run.fileCount },
    });
    return NextResponse.json({ ok: true, run });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[backups/code] run failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "code backup failed" }, { status: 500 });
  }
}
