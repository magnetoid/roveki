import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { backupRuns } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { driveConfigured } from "@/lib/backup/drive";
import { runBackup, runBackupSelfTest, BackupError } from "@/lib/backup/core";
import { DriveError } from "@/lib/backup/drive";
import { readStored } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
// A full dump + Drive upload takes a while on real data.
export const maxDuration = 300;

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const db = await getDb();
    const runs = await db.select().from(backupRuns).orderBy(desc(backupRuns.id)).limit(100);
    const selfTest = (await readStored()).backupSelfTest ?? null;
    return NextResponse.json({ configured: await driveConfigured(), runs, selfTest });
  } catch (err) {
    return handleApiError(err, { tag: "[backups] list failed:" });
  }
}

const runSchema = z
  .object({
    type: z.unknown().optional(), // route checks === "incremental" itself, else "full"
    action: z.unknown().optional(), // "selftest" → verify restorability instead of backing up
  })
  .passthrough();

/** Run a backup now (admin) — body { type: "full" | "incremental" } — or verify
 * restorability of the latest chain with { action: "selftest" } (read-only). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, runSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    if (b.action === "selftest") {
      const result = await runBackupSelfTest();
      await audit({ userId: user.id, action: "backup.selftest", entity: "backup", entityId: "selftest", detail: { ok: result.ok, runsChecked: result.runsChecked } });
      return NextResponse.json({ ok: true, selfTest: result });
    }

    const type = b.type === "incremental" ? "incremental" : "full";
    const result = await runBackup(type, user.id);
    await audit({ userId: user.id, action: "backup.run", entity: "backup", entityId: result.runId, detail: { type, sizeBytes: result.sizeBytes } });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof BackupError || err instanceof DriveError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return handleApiError(err, { tag: "[backups] run failed:", message: "backup failed" });
  }
}
