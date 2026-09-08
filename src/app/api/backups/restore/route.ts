import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { restoreBackup, restorePreview, runBackup, BackupError } from "@/lib/backup/core";
import { DriveError } from "@/lib/backup/drive";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const restoreSchema = z
  .object({
    runId: z.unknown().optional(), // route coerces via Number(b.runId) + hand-validates
    confirm: z.unknown().optional(), // route checks === "RESTORE" itself
    force: z.unknown().optional(), // route checks truthiness itself
  })
  .passthrough();

/** Preview what a restore would replay (admin): ?runId= → chain + per-table
 * row counts from the stored manifests. No Drive download, no writes. */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const runId = Number(new URL(req.url).searchParams.get("runId"));
    if (!Number.isInteger(runId) || runId <= 0) return NextResponse.json({ error: "bad runId" }, { status: 400 });
    return NextResponse.json(await restorePreview(runId));
  } catch (err) {
    if (err instanceof BackupError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err, { tag: "[backups] preview failed:" });
  }
}

/** Restore a backup run (admin). body: { runId, confirm: "RESTORE" }.
 * Upserts by primary key — lost/damaged rows come back, newer rows are kept.
 * A safety incremental is taken first so even a restore can be undone. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, restoreSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const runId = Number(b.runId);
    if (!Number.isInteger(runId) || runId <= 0) return NextResponse.json({ error: "bad runId" }, { status: 400 });
    if (b.confirm !== "RESTORE") {
      return NextResponse.json({ error: 'Type RESTORE to confirm.' }, { status: 400 });
    }

    // Safety net: snapshot current state before touching anything. If the snapshot
    // FAILS, abort instead of silently proceeding — a restore is upsert-only but still
    // overwrites every field edited since the backup, and without the safety snapshot
    // that change is unrecoverable (a failing backup often means Drive is degraded,
    // which is frequently WHY someone is restoring). `force:true` overrides knowingly.
    let safetyRunId: number | null = null;
    try {
      safetyRunId = (await runBackup("incremental", user.id)).runId;
    } catch (e) {
      console.error("[backups] pre-restore safety backup failed:", e);
      if (!b.force) {
        return NextResponse.json(
          {
            error:
              "Pre-restore safety snapshot failed, so the restore was aborted to keep your current data recoverable. Retry when backups are healthy, or resend with force:true to override.",
            code: "safety_snapshot_failed",
          },
          { status: 409 },
        );
      }
    }

    const result = await restoreBackup(runId);
    await audit({
      userId: user.id,
      action: "backup.restore",
      entity: "backup",
      entityId: runId,
      detail: {
        runsApplied: result.runsApplied,
        safetyRunId,
        rows: Object.values(result.tables).reduce((a, b) => a + b, 0),
        // Record which GDPR erasures were re-applied so the compliance trail shows
        // the restore didn't silently un-erase anyone (audit C3).
        erasuresReapplied: result.erasuresReapplied,
      },
    });
    return NextResponse.json({ ok: true, ...result, safetyRunId });
  } catch (err) {
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return handleApiError(err, { tag: "[backups] restore failed:" });
  }
}
