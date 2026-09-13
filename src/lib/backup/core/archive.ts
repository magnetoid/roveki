/**
 * Assembling a run's tables into one gzipped archive, isolating any table that
 * fails so the rest still land.
 */
import { deadline } from "@/lib/runtime/deadline";

import {
  actualColumnsByTable,
  dumpTable,
  rowWatermark,
  stripSecrets,
} from "./dump";
import { type Archive, BackupError, tableRegistry } from "./registry";
export interface RunResult {
  runId: number;
  filename: string;
  sizeBytes: number;
  tables: Record<string, number>;
  /** Tables that failed to dump this run (name → error). Empty on a clean run. */
  tableErrors: Record<string, string>;
  /** Tables dumped with one or more schema columns missing from the DB (name →
   * missing snake_case columns) — a migration generated but not yet applied.
   * Non-fatal: the rows are still captured, just without those columns. */
  driftWarnings: Record<string, string[]>;
}

/** Build a dump of all in-scope tables. Exported separately from runBackup so
 * the dump/restore round-trip is testable without a Drive account. A table
 * that fails to dump is recorded in tableErrors and skipped — one bad table
 * must not sink the whole archive. */
export async function buildArchive(
  type: "full" | "incremental",
  prevMarks: Record<string, string | number> = {},
  /**
   * Wall clock for the whole dump. Checked BETWEEN tables, and on expiry this
   * THROWS rather than returning what it has.
   *
   * That is deliberately unlike every other budgeted step in this app, and the
   * difference is the point. Elsewhere, stopping early means doing less work and
   * resuming next tick — safe. Here it would mean uploading an archive that is
   * missing tables while looking exactly like a complete one, and the moment
   * anybody restores from it the missing rows are simply gone. A backup that
   * silently isn't a backup is worse than a backup that failed loudly, so a run
   * that cannot finish is failed, recorded with its reason, and retried on the
   * next 6-hourly tick.
   *
   * Omitted = unbounded (manual runs from the admin page, and scripts).
   */
  budgetMs?: number,
): Promise<{
  archive: Archive;
  manifest: Record<string, number>;
  watermarks: Record<string, string | number>;
  tableErrors: Record<string, string>;
  driftWarnings: Record<string, string[]>;
}> {
  const archive: Archive = {
    version: 1,
    type,
    createdAt: new Date().toISOString(),
    appCommit: process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT_SHA ?? null,
    tables: {},
  };
  const manifest: Record<string, number> = {};
  const watermarks: Record<string, string | number> = { ...prevMarks };
  const tableErrors: Record<string, string> = {};
  const driftWarnings: Record<string, string[]> = {};

  // One snapshot of the DB's real columns; dump only those (see actualColumnsByTable).
  const dbCols = await actualColumnsByTable();

  const budget = deadline(budgetMs);
  for (const info of tableRegistry()) {
    if (budget.expired()) {
      // Named tables, not a count: whoever reads this needs to know how far it
      // got to judge whether the schedule or the store is the problem.
      const done = Object.keys(manifest).length;
      throw new BackupError(
        `Backup ran out of time after ${done}/${tableRegistry().length} tables (last: ${info.name}). ` +
          `Nothing was uploaded — a partial archive would restore as data loss. Retrying on the next scheduled run.`,
        504,
      );
    }
    const since = type === "incremental" ? prevMarks[info.name] : undefined;
    // Restrict the dump to schema columns that physically exist in this DB. A
    // column present in the schema but not the DB (an unapplied migration) is
    // recorded as a drift warning and left out rather than throwing the table.
    const present = dbCols.get(info.name);
    const live = present ? info.columns.filter((c) => present.has(c.sqlName)) : info.columns;
    const missing = info.columns.filter((c) => !live.includes(c));
    if (present && missing.length) {
      driftWarnings[info.name] = missing.map((c) => c.sqlName);
      console.warn(
        `[backups] ${info.name}: ${missing.length} schema column(s) absent from DB (migration not applied?) — dumping without them: ${driftWarnings[info.name].join(", ")}`,
      );
    }
    try {
      const rows = stripSecrets(info.name, await dumpTable(info, since, live, { budget }));
      if (type === "full" || rows.length) archive.tables[info.name] = rows;
      manifest[info.name] = rows.length;
      const mark = rowWatermark(info, rows);
      if (mark !== undefined) watermarks[info.name] = mark;
    } catch (e) {
      // Watermark untouched on failure so the next incremental re-covers this
      // table from the last good mark instead of silently skipping the gap.
      tableErrors[info.name] = e instanceof Error ? e.message.slice(0, 300) : "dump failed";
    }
  }
  if (Object.keys(tableErrors).length) archive.partial = true;
  return { archive, manifest, watermarks, tableErrors, driftWarnings };
}
