import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { downloadArchive, BackupError } from "@/lib/backup/core";
import { DriveError } from "@/lib/backup/drive";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Download a run's archive (admin) — checksum-verified bytes straight from
 * Drive, for keeping offline copies outside Google. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const { id } = await ctx.params;
    const runId = Number(id);
    if (!Number.isInteger(runId) || runId <= 0) return NextResponse.json({ error: "bad run id" }, { status: 400 });

    const { run, content } = await downloadArchive(runId);
    await audit({ userId: user.id, action: "backup.download", entity: "backup", entityId: runId });
    return new NextResponse(new Uint8Array(content), {
      headers: {
        "content-type": "application/gzip",
        "content-length": String(content.length),
        "content-disposition": `attachment; filename="${(run.filename ?? `roveki-backup-${runId}.json.gz`).replace(/[^\w.-]/g, "_")}"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return handleApiError(err, { tag: "[backups] download failed:", message: "download failed" });
  }
}
