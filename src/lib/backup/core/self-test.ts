/**
 * The restore self-test — an archive that cannot be read back is not a backup,
 * and the only way to know is to try.
 */

import { type Archive, type TableInfo, tableRegistry } from "./registry";
import { lastSuccessfulRun } from "./dump";
import { loadArchive, restoreChain } from "./restore";
import { notifyBackupFailure } from "./runner";
/* ---------------------- restore self-test ----------------------- */

export interface ArchiveAuditProblem {
  table: string;
  problem: string;
}

/** Pure integrity audit of a parsed archive against its run's manifest: every
 * manifested table present with the promised row count, and the sampled row's
 * timestamp columns actually parse — reviveRow converts silently, so garbage in
 * a date column would otherwise surface only as a failed INSERT mid-restore. */
export function auditArchive(archive: Archive, manifest: Record<string, number>): ArchiveAuditProblem[] {
  const problems: ArchiveAuditProblem[] = [];
  const registry = new Map(tableRegistry().map((t: TableInfo) => [t.name, t]));
  for (const [table, expected] of Object.entries(manifest ?? {})) {
    const rows = archive.tables[table];
    if (!rows) {
      // Incrementals legitimately OMIT zero-row tables from the archive while
      // still recording them in the manifest at count 0 (buildArchive). An
      // absent table that the manifest promises 0 rows for is fully restorable —
      // only a *non-empty* promise with no data is a real gap. (A full backup
      // always includes empty tables as [], so this never masks a full's loss.)
      if (Number(expected) === 0) continue;
      problems.push({ table, problem: `missing from archive (manifest promises ${expected} rows)` });
      continue;
    }
    if (rows.length !== Number(expected)) {
      problems.push({ table, problem: `row count ${rows.length} ≠ manifest ${expected}` });
    }
    const info = registry.get(table);
    if (info && rows.length) {
      const sample = rows[0];
      for (const c of info.columns) {
        if (c.dataType !== "date" || !(c.jsName in sample)) continue;
        const v = sample[c.jsName];
        if (v == null) continue;
        if (typeof v !== "string" || Number.isNaN(new Date(v).getTime())) {
          problems.push({ table, problem: `column ${c.jsName}: unparseable timestamp in sampled row` });
        }
      }
    }
  }
  return problems;
}

export interface SelfTestResult {
  ok: boolean;
  at: string;
  runsChecked: number;
  tables: number;
  rows: number;
  problems: { run: number; table: string; problem: string }[];
  error?: string;
}

/**
 * Prove the latest backup chain actually restores — don't assume it. Walks the
 * same read path a real restore uses (Drive download → checksum → decrypt →
 * gunzip → JSON parse via loadArchive) for every archive in the chain, then
 * audits each against its stored manifest. Touches NO application tables — it
 * only reads, so it is always safe to run. Result is stored (Settings blob) for
 * the Backups panel; failures alert the admins like a failed backup would.
 */
export async function runBackupSelfTest(): Promise<SelfTestResult> {
  const at = new Date().toISOString();
  const finish = async (res: SelfTestResult): Promise<SelfTestResult> => {
    try {
      const { mergeCredentials } = await import("@/lib/settings");
      await mergeCredentials({ backupSelfTest: res });
    } catch {
      /* recording is best-effort */
    }
    if (!res.ok) {
      await notifyBackupFailure(0, `Restore self-test failed: ${res.error ?? `${res.problems.length} integrity problem(s)`}`);
    }
    return res;
  };

  try {
    const last = await lastSuccessfulRun();
    if (!last) return finish({ ok: false, at, runsChecked: 0, tables: 0, rows: 0, problems: [], error: "no successful backup to verify yet" });

    const chain = await restoreChain(last.id);
    let tables = 0;
    let rows = 0;
    const problems: SelfTestResult["problems"] = [];
    for (const run of chain) {
      const archive = await loadArchive(run); // the real restore read path
      for (const p of auditArchive(archive, run.manifest ?? {})) problems.push({ run: run.id, ...p });
      tables += Object.keys(archive.tables).length;
      for (const r of Object.values(archive.tables)) rows += r.length;
    }
    return finish({ ok: problems.length === 0, at, runsChecked: chain.length, tables, rows, problems: problems.slice(0, 20) });
  } catch (e) {
    return finish({
      ok: false,
      at,
      runsChecked: 0,
      tables: 0,
      rows: 0,
      problems: [],
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** Weekly cadence for the cron: self-test only when the last result is >6.5 days
 * old (or absent), so it rides the daily tick without re-downloading archives
 * every day. */
export async function runDueSelfTest(): Promise<SelfTestResult | null> {
  try {
    // readStored (not getCredentials): the assembled view only exposes an
    // explicit field list; this status object lives in the raw blob.
    const { readStored } = await import("@/lib/settings");
    const prev = (await readStored()).backupSelfTest;
    if (prev?.at && Date.now() - new Date(prev.at).getTime() < 6.5 * 86_400_000) return null;
  } catch {
    /* unreadable state → just run it */
  }
  return runBackupSelfTest();
}
