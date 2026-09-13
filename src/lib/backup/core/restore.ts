/**
 * Putting rows back: upsert by primary key, so lost rows return and rows
 * created after the backup are kept. Restoring an incremental replays the
 * chain from the last full backup forward.
 */
import { gunzipSync } from "node:zlib";
import { sql, asc } from "drizzle-orm";
import { getDb } from "@/db";
import { backupRuns, type BackupRun } from "@/db/schema";
import { eq } from "drizzle-orm";
import { erasuresSince, gdprDelete, type ErasureRecord } from "@/lib/compliance/gdpr";
import { getDriveConfig, downloadFile, DriveError } from "../drive";
import { decryptBytes, isEncryptedArchive } from "@/lib/crypto";

import { stripSecrets } from "./dump";
import {
  type Archive,
  BackupError,
  type TableInfo,
  archiveChecksum,
  isUniqueViolation,
  tableRegistry,
} from "./registry";
/** Apply one archive's tables onto the live DB (upsert). Counterpart of buildArchive. */
export async function applyArchive(archive: Archive): Promise<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const info of tableRegistry()) {
    const rows = archive.tables[info.name];
    if (!rows?.length) continue;
    try {
      totals[info.name] = await restoreTable(info, stripSecrets(info.name, rows));
    } catch (e) {
      // Per-table isolation (#2): restoreTable already skips per-row unique
      // collisions, so a throw here is an unexpected table-level failure. It must
      // NOT abort every LATER table and leave a half-restored DB during DR —
      // record 0, log it for the admin, and keep replaying the rest.
      totals[info.name] = 0;
      console.error(`[backups] restore of "${info.name}" failed — skipping this table, continuing:`, e);
    }
  }
  return totals;
}

/** Revive JSON values into what drizzle insert expects (Dates from ISO). */
export function reviveRow(info: TableInfo, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of info.columns) {
    if (!(c.jsName in row)) continue; // column added after this backup → default
    const v = row[c.jsName];
    out[c.jsName] = c.dataType === "date" && typeof v === "string" ? new Date(v) : v;
  }
  return out;
}

export const CHUNK = 500;

/** Upsert one table's rows from an archive. Returns rows applied. */
export async function restoreTable(info: TableInfo, rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0;
  const db = await getDb();
  // Upsert key: the PK, or a UNIQUE index for no-PK tables. Falling back to a bare
  // INSERT for a table that has a unique constraint would throw on restore.
  const keyCols = info.pk.length ? info.pk : (info.conflictTarget ?? []);
  const target = keyCols.map((p) => (info.table as unknown as Record<string, never>)[p]);

  // Build the ON CONFLICT SET only from columns actually present in this archive.
  // If we included every current schema column, a column added AFTER the backup
  // was taken would resolve to `excluded."col"` = its DEFAULT/NULL and silently
  // overwrite live data on every conflicting row (reviveRow drops such columns
  // from the INSERT, so excluded.col is the default).
  const present = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) present.add(k);
  const nonKey = info.columns.filter((c) => !keyCols.includes(c.jsName) && present.has(c.jsName));
  const set: Record<string, unknown> = {};
  for (const c of nonKey) set[c.jsName] = sql.raw(`excluded."${c.sqlName}"`);

  const applyRows = async (rs: never[]) => {
    if (!keyCols.length) await db.insert(info.table).values(rs);
    else if (nonKey.length) await db.insert(info.table).values(rs).onConflictDoUpdate({ target: target as never, set });
    else await db.insert(info.table).values(rs).onConflictDoNothing({ target: target as never });
  };

  let applied = 0;
  let skipped = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => reviveRow(info, r));
    try {
      await applyRows(chunk as never[]);
      applied += chunk.length;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // A row collides on a SECONDARY unique index — one NOT used as the upsert
      // arbiter (which is only the PK / conflictTarget) — e.g. an external_id or
      // Twilio SID now held by a DIFFERENT pk after an erase-and-reinsert. The
      // whole restore is untransacted, so this used to abort mid-replay and leave
      // a half-restored DB precisely during disaster recovery (#2). Degrade the
      // chunk to row-by-row so only the genuinely-conflicting archived row is
      // skipped (the live row keeps the unique value) and every other row lands.
      for (const row of chunk) {
        try {
          await applyRows([row] as never[]);
          applied += 1;
        } catch (e2) {
          if (!isUniqueViolation(e2)) throw e2;
          skipped += 1;
        }
      }
    }
  }
  if (skipped) {
    console.warn(
      `[backups] restore ${info.name}: skipped ${skipped} archived row(s) that collided on a secondary unique index (kept the live row).`,
    );
  }

  // Bump serial sequences past the restored ids so future inserts don't collide.
  // Only when the PK column actually owns a sequence — e.g. product_cost's PK is
  // an externally-assigned Woo product id with no sequence, where
  // pg_get_serial_sequence returns NULL and setval(NULL, …) would error and (with
  // no surrounding transaction) abort the rest of the restore. The CASE guard
  // makes setval run only when a sequence exists.
  if (info.pk.length === 1) {
    const pkCol = info.columns.find((c) => c.jsName === info.pk[0])!;
    if (pkCol.dataType === "number") {
      await db.execute(
        sql.raw(
          `SELECT CASE WHEN pg_get_serial_sequence('"${info.name}"', '${pkCol.sqlName}') IS NOT NULL
             THEN setval(pg_get_serial_sequence('"${info.name}"', '${pkCol.sqlName}'), COALESCE((SELECT MAX("${pkCol.sqlName}") FROM "${info.name}"), 1))
           END`,
        ),
      );
    }
  }
  return applied;
}

/** Download + parse a run's archive, verifying its stored checksum first —
 * a corrupted or tampered file must never be upserted onto the live DB. */
export async function loadArchive(run: BackupRun): Promise<Archive> {
  const cfg = await getDriveConfig();
  if (!cfg) throw new BackupError("Google Drive isn't configured.", 503);
  let raw: Buffer;
  try {
    raw = await downloadFile(cfg, run.driveFileId!);
  } catch (e) {
    if (e instanceof DriveError && e.status === 404) {
      throw new BackupError("That backup file no longer exists on Drive.", 404);
    }
    throw e;
  }
  if (run.checksum && archiveChecksum(raw) !== run.checksum) {
    throw new BackupError(
      `Archive checksum mismatch for run #${run.id} — the file on Drive is corrupted or was altered; refusing to restore it.`,
      409,
    );
  }
  // Pre-encryption archives are plaintext gzip; newer ones are encrypted (magic
  // header) — auto-detect so both restore.
  const gz = isEncryptedArchive(raw) ? decryptBytes(raw) : raw;
  const archive = JSON.parse(gunzipSync(gz).toString()) as Archive;
  if (archive.version !== 1 || !archive.tables) throw new BackupError("Unrecognized backup archive format.", 400);
  return archive;
}

/** The chain of runs a restore must replay: the latest FULL at or before the
 * chosen run, then every later successful run up to and including it. */
export async function restoreChain(runId: number): Promise<BackupRun[]> {
  const db = await getDb();
  const [chosen] = await db.select().from(backupRuns).where(eq(backupRuns.id, runId)).limit(1);
  if (!chosen || chosen.status !== "done" || !chosen.driveFileId) {
    throw new BackupError("That backup run isn't restorable.", 400);
  }
  if (chosen.type === "full") return [chosen];
  const runs = await db.select().from(backupRuns).where(eq(backupRuns.status, "done")).orderBy(asc(backupRuns.id));
  const upTo = runs.filter((r) => r.id <= chosen.id && r.driveFileId);
  const lastFullIdx = upTo.map((r) => r.type).lastIndexOf("full");
  if (lastFullIdx === -1) throw new BackupError("No full backup precedes this incremental — restore impossible.", 400);
  return upTo.slice(lastFullIdx);
}

export interface RestorePreview {
  runs: { id: number; type: string; filename: string | null; startedAt: string | null; sizeBytes: number | null }[];
  /** Summed per-table row counts across the whole chain (from stored manifests). */
  tables: Record<string, number>;
  totalRows: number;
  /** GDPR erasures performed AFTER this archive's snapshot — their PII is still in
   * the archive, so a plain restore would resurrect it. The restore re-applies
   * them automatically; this warns the admin up front (audit C3). */
  erasuresAtRisk: { customerKey: string; erasedAt: string | null }[];
}

/** The snapshot boundary for a restore chain: the FULL backup at its base
 * (chain[0]). Its data predates any later erasure, so an erasure after this time
 * is at risk of being resurrected. */
export function chainSnapshotTime(chain: BackupRun[]): Date {
  return chain[0]?.startedAt ?? new Date(0);
}

/** What a restore of this run would replay — chain + per-table counts, straight
 * from the stored manifests (no Drive download needed) — plus any GDPR erasures
 * the restore would undo (and then re-apply). */
export async function restorePreview(runId: number): Promise<RestorePreview> {
  const chain = await restoreChain(runId);
  const tables: Record<string, number> = {};
  for (const run of chain) {
    for (const [t, n] of Object.entries((run.manifest ?? {}) as Record<string, number>)) {
      if (n > 0) tables[t] = (tables[t] ?? 0) + n;
    }
  }
  const atRisk = await erasuresSince(chainSnapshotTime(chain)).catch(() => [] as ErasureRecord[]);
  return {
    runs: chain.map((r) => ({
      id: r.id,
      type: r.type,
      filename: r.filename,
      startedAt: r.startedAt?.toISOString() ?? null,
      sizeBytes: r.sizeBytes,
    })),
    tables,
    totalRows: Object.values(tables).reduce((a, b) => a + b, 0),
    erasuresAtRisk: atRisk.map((e) => ({ customerKey: e.customerKey, erasedAt: e.erasedAt?.toISOString() ?? null })),
  };
}

export interface RestoreResult {
  runsApplied: number;
  tables: Record<string, number>;
  /** GDPR erasures re-applied after the replay (audit C3) — subjects whose PII
   * the archive resurrected and that were re-deleted to honour the erasure. */
  erasuresReapplied: string[];
}

/** Replay a run chain onto the current database (upsert — nothing is deleted),
 * then re-apply any GDPR erasure recorded after the archive's snapshot: the
 * upsert resurrects those subjects' PII from the archive, and a right-to-be-
 * forgotten erasure must not be silently undone by a restore (audit C3). The
 * pre-restore safety snapshot (taken by the API) still lets an admin reverse
 * this if the restore was meant to recover a mistaken erasure. */
export async function restoreBackup(runId: number): Promise<RestoreResult> {
  const chain = await restoreChain(runId);
  const totals: Record<string, number> = {};
  for (const run of chain) {
    const archive = await loadArchive(run);
    const applied = await applyArchive(archive);
    for (const [name, n] of Object.entries(applied)) totals[name] = (totals[name] ?? 0) + n;
  }
  // Re-apply erasures the replay may have resurrected. journal:false so we don't
  // duplicate the original journal row — the erasure already stands on record.
  const atRisk = await erasuresSince(chainSnapshotTime(chain)).catch(() => [] as ErasureRecord[]);
  const erasuresReapplied: string[] = [];
  for (const e of atRisk) {
    try {
      await gdprDelete(e.customerKey, { erasedByUserId: e.erasedByUserId, journal: false });
      erasuresReapplied.push(e.customerKey);
    } catch (err) {
      console.error(`[backups] failed to re-apply erasure for ${e.customerKey} after restore:`, err);
    }
  }
  return { runsApplied: chain.length, tables: totals, erasuresReapplied };
}

/** Fetch a run's raw archive bytes (checksum-verified) for local download. */
export async function downloadArchive(runId: number): Promise<{ run: BackupRun; content: Buffer }> {
  const db = await getDb();
  const [run] = await db.select().from(backupRuns).where(eq(backupRuns.id, runId)).limit(1);
  if (!run?.driveFileId) throw new BackupError("That run has no archive on Drive.", 404);
  const cfg = await getDriveConfig();
  if (!cfg) throw new BackupError("Google Drive isn't configured.", 503);
  const content = await downloadFile(cfg, run.driveFileId);
  if (run.checksum && archiveChecksum(content) !== run.checksum) {
    throw new BackupError(`Archive checksum mismatch for run #${run.id} — the file on Drive is corrupted.`, 409);
  }
  // Hand back the usable gzip, decrypting the stored copy if it's encrypted.
  return { run, content: isEncryptedArchive(content) ? decryptBytes(content) : content };
}
