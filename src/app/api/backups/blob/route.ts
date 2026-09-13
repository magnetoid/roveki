import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { driveConfigured, DriveError } from "@/lib/backup/drive";
import { BackupError } from "@/lib/backup/core";
import { fileStorageConfigured } from "@/lib/compliance/documents";
import { runBlobBackup, restoreBlobBackup, getBlobBackupRuns } from "@/lib/backup/blob";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
// Fetching every document file + gzip + Drive upload (or the reverse on restore) takes a moment.
export const maxDuration = 300;

/** List document-file (Blob) backup runs (admin). */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const [driveOn, runs] = await Promise.all([driveConfigured(), getBlobBackupRuns()]);
    return NextResponse.json({ configured: driveOn, fileStorageConfigured: fileStorageConfigured(), runs });
  } catch (err) {
    return handleApiError(err, { tag: "[backups/blob] list failed:" });
  }
}

const postSchema = z.object({ action: z.enum(["run", "restore"]).optional(), id: z.string().optional() });

/** Back up (action:"run") or re-upload (action:"restore", id) the document files. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, postSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    if (body.action === "restore") {
      if (!body.id) return NextResponse.json({ error: "missing backup id" }, { status: 400 });
      const result = await restoreBlobBackup(body.id);
      await audit({
        userId: user.id,
        action: "backup.blob.restore",
        entity: "backup",
        entityId: body.id,
        detail: result,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    const run = await runBlobBackup(user.id);
    await audit({
      userId: user.id,
      action: "backup.blob.run",
      entity: "backup",
      entityId: run.id,
      detail: { status: run.status, sizeBytes: run.sizeBytes, fileCount: run.fileCount },
    });
    return NextResponse.json({ ok: true, run });
  } catch (err) {
    // Custom-status errors keep their branch; everything else falls through to
    // the blessed handleApiError tail (ADR 0020).
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return handleApiError(err, { tag: "[backups/blob] failed:" });
  }
}
