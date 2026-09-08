import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { DriveError } from "@/lib/backup/drive";
import { BackupError } from "@/lib/backup/core";
import { downloadCodeBackup } from "@/lib/backup/code";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Download a code backup's archive (admin) — checksum-verified bytes from Drive. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const { id } = await ctx.params;
    const { filename, content } = await downloadCodeBackup(id);
    await audit({ userId: user.id, action: "backup.code.download", entity: "backup", entityId: id });
    return new NextResponse(new Uint8Array(content), {
      headers: {
        "content-type": "application/gzip",
        "content-length": String(content.length),
        "content-disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return handleApiError(err, { tag: "[backups/code] download failed:", message: "download failed" });
  }
}
