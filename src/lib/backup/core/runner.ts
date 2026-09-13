/**
 * Running a backup end to end: the scheduled policy, Drive upload, retention
 * pruning, failure alerts, and closing out runs the host killed mid-dump.
 */
import { gzipSync } from "node:zlib";
import { brandFileSlug } from "@/lib/settings";
import { sql, and, lt } from "drizzle-orm";
import { getDb, getClient } from "@/db";
import { backupRuns, users } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { notifySafe } from "@/lib/messaging/notify";
import { logError } from "@/lib/observability/error-log";
import { getDriveConfig, uploadFile, deleteFile } from "../drive";
import { backupEncryptionAvailable, encryptBytes } from "@/lib/crypto";

import { type RunResult, buildArchive } from "./archive";
import { lastSuccessfulRun } from "./dump";
import { BackupError, KEEP_FULLS, archiveChecksum } from "./registry";
/** Alert every active admin + the error log — a silent backup failure defeats
 * the whole point of backups. Best-effort: alerting never masks the failure. */
export async function notifyBackupFailure(runId: number, message: string): Promise<void> {
  try {
    const db = await getDb();
    const admins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.active, true), eq(users.role, "admin")));
    await notifySafe(
      admins.map((a) => a.id),
      {
        type: "backup_failed",
        title: "Backup failed",
        body: message.slice(0, 300),
        href: "/admin/backups",
      },
    );
  } catch {
    /* never throw from the alert path */
  }
  await logError({ source: "cron", message: `Backup run #${runId} failed: ${message}`, meta: { runId } });
}

/** Run a backup and upload it to Drive. Incrementals fall back to FULL when
 * there is no prior successful run to diff against. A partially-failed dump
 * still uploads (flagged partial) but the run is marked failed and admins are
 * notified — its watermarks are not consumed (incrementals diff from the last
 * DONE run), so nothing is silently skipped. */
/** Filename-safe UTC timestamp from an ISO string: 2026-07-07_16-20-11. */
export function fileStamp(iso: string): string {
  return iso.replace("T", "_").replace(/[:.]/g, "-").slice(0, 19);
}

export async function runBackup(type: "full" | "incremental", startedBy: number | null): Promise<RunResult>;
export async function runBackup(
  type: "full" | "incremental",
  startedBy: number | null,
  opts: { skipIfEmpty?: true; budgetMs?: number },
): Promise<RunResult | null>;
export async function runBackup(
  type: "full" | "incremental",
  startedBy: number | null,
  opts?: { skipIfEmpty?: boolean; budgetMs?: number },
): Promise<RunResult | null> {
  const cfg = await getDriveConfig();
  if (!cfg) throw new BackupError("Google Drive isn't configured — add the service account in Settings → Connectors.", 503);

  const prev = type === "incremental" ? await lastSuccessfulRun() : null;
  const effectiveType = type === "incremental" && !prev ? "full" : type;
  const prevMarks = (prev?.watermarks ?? {}) as Record<string, string | number>;

  const db = await getDb();
  const [run] = await db
    .insert(backupRuns)
    .values({ type: effectiveType, status: "running", startedBy: startedBy ?? undefined })
    .returning();

  try {
    const { archive, manifest, watermarks, tableErrors, driftWarnings } = await buildArchive(effectiveType, prevMarks, opts?.budgetMs);
    const failedTables = Object.keys(tableErrors);
    // Nothing changed since the last successful run → skip the upload entirely so
    // hourly scheduled incrementals don't litter Drive with empty archives.
    const totalRows = Object.values(manifest).reduce((a, b) => a + b, 0);
    if (opts?.skipIfEmpty && effectiveType === "incremental" && totalRows === 0 && !failedTables.length) {
      await db.delete(backupRuns).where(eq(backupRuns.id, run.id));
      return null;
    }
    // White-label: archives carry the workspace's brand slug ("roveki" when unset).
    const filename = `${await brandFileSlug()}-database-${effectiveType}-${fileStamp(archive.createdAt)}${archive.partial ? "-partial" : ""}.json.gz`;
    // Level 6: near-identical ratio to 9 on JSON at a fraction of the CPU time.
    const gz = gzipSync(Buffer.from(JSON.stringify(archive)), { level: 6 });
    // Encrypt-at-rest before upload so customer PII isn't cleartext on Drive. The
    // checksum is of the STORED bytes so integrity + the encrypted/plaintext
    // auto-detect on download both work; pre-encryption archives stay restorable.
    const encrypted = backupEncryptionAvailable();
    const content = encrypted ? encryptBytes(gz) : gz;
    const checksum = archiveChecksum(content);
    const file = await uploadFile(cfg, filename, content, encrypted ? "application/octet-stream" : "application/gzip");

    await db
      .update(backupRuns)
      .set({
        status: failedTables.length ? "failed" : "done",
        error: failedTables.length ? `Tables failed to dump: ${failedTables.join(", ")}` : null,
        driveFileId: file.id,
        filename,
        sizeBytes: content.length,
        manifest,
        watermarks,
        checksum,
        tableErrors: failedTables.length ? tableErrors : null,
        finishedAt: new Date(),
      })
      .where(eq(backupRuns.id, run.id));

    if (failedTables.length) {
      const msg = `Partial archive uploaded — ${failedTables.length} table(s) failed to dump: ${failedTables.join(", ")}`;
      await notifyBackupFailure(run.id, msg);
      throw new BackupError(msg, 500);
    }

    // Housekeeping on the success path only; a pruning hiccup never fails the run.
    try {
      await pruneOldBackups();
    } catch (e) {
      console.error("[backups] retention pruning failed (continuing):", e);
    }

    return { runId: run.id, filename, sizeBytes: content.length, tables: manifest, tableErrors: {}, driftWarnings };
  } catch (e) {
    if (!(e instanceof BackupError)) {
      // Upload/infra failure (the partial-dump path above already recorded itself).
      await db
        .update(backupRuns)
        .set({ status: "failed", error: e instanceof Error ? e.message : "backup failed", finishedAt: new Date() })
        .where(eq(backupRuns.id, run.id));
      await notifyBackupFailure(run.id, e instanceof Error ? e.message : "backup failed");
    }
    throw e;
  }
}

/** Delete archives (Drive file + run row) older than the last KEEP_FULLS
 * successful fulls. Rows whose Drive delete fails are kept for a retry on the
 * next run. Returns how many runs were pruned. */
export async function pruneOldBackups(): Promise<number> {
  const cfg = await getDriveConfig();
  if (!cfg) return 0;
  const db = await getDb();
  const fulls = await db
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.status, "done"), eq(backupRuns.type, "full")))
    .orderBy(desc(backupRuns.startedAt))
    .limit(KEEP_FULLS);
  if (fulls.length < KEEP_FULLS) return 0;
  const cutoff = fulls[fulls.length - 1].startedAt;
  if (!cutoff) return 0;

  const old = await db.select().from(backupRuns).where(lt(backupRuns.startedAt, cutoff));
  let pruned = 0;
  for (const run of old) {
    if (run.driveFileId) {
      try {
        await deleteFile(cfg, run.driveFileId);
      } catch (e) {
        console.error(`[backups] could not prune Drive file for run #${run.id} (will retry):`, e);
        continue;
      }
    }
    await db.delete(backupRuns).where(eq(backupRuns.id, run.id));
    pruned++;
  }
  return pruned;
}

/** Cron policy: weekly full, otherwise daily incremental. No-op (returns null)
 * when Drive is unconfigured or a backup ran recently. */
/**
 * Close out backup runs the platform killed mid-dump.
 *
 * `sync_runs` has had a presumed-dead sweep for months; `backup_runs` never got
 * one, so a run killed at the function's time limit stayed `status='running'`
 * forever. That is not cosmetic: `lastSuccessfulRun()` drives which rows an
 * incremental resumes from, the admin page shows a backup apparently still in
 * flight days later, and a genuinely stuck run is indistinguishable from a
 * healthy one. Six hours is well past the longest observed run (16 seconds).
 */
export async function sweepAbandonedBackups(): Promise<number> {
  const { rows } = await getClient().query<{ id: number }>(
    `UPDATE backup_runs SET status = 'failed', finished_at = now(),
       error = 'Presumed dead: no completion after 6h. The run was almost certainly killed at the platform time limit; nothing was uploaded.'
     WHERE status = 'running' AND started_at < now() - interval '6 hours'
     RETURNING id`,
  );
  if (rows.length) console.warn(`[backups] closed ${rows.length} abandoned backup run(s)`);
  return rows.length;
}

export async function runDueBackup(opts: { budgetMs?: number } = {}): Promise<RunResult | null> {
  const cfg = await getDriveConfig();
  if (!cfg) return null;
  // Before deciding what is due: a run stuck at 'running' would otherwise skew
  // both the "last full" and "last successful" reads below.
  await sweepAbandonedBackups().catch((e) => console.error("[backups] abandoned-run sweep failed:", e));
  const db = await getDb();
  const [lastFull] = await db
    .select()
    .from(backupRuns)
    .where(sql`${backupRuns.status} = 'done' AND ${backupRuns.type} = 'full'`)
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  const last = await lastSuccessfulRun();
  const age = (d?: Date | null) => (d ? Date.now() - d.getTime() : Infinity);
  if (age(lastFull?.startedAt) > 7 * 86_400_000) return runBackup("full", null, { budgetMs: opts.budgetMs });
  // Incremental every ~6h. This is an OFF-PLATFORM copy — Neon PITR is the
  // primary fast rollback (v0.4.61), so it needn't be minute-fresh. A longer
  // cadence sharply cuts redundant egress: mutable tables without an `updatedAt`
  // (notably `messages`) are re-read in FULL each incremental, so a frequent
  // schedule re-streams the whole messages table just to catch a few new rows.
  // Only uploads when something actually changed (skipIfEmpty).
  if (age(last?.startedAt) > 5.5 * 3_600_000) return runBackup("incremental", null, { skipIfEmpty: true, budgetMs: opts.budgetMs });
  return null;
}
