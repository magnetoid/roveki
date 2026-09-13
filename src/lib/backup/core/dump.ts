/**
 * Reading rows out. Every table crosses the wire in keyset-paginated pages of
 * 500 — one unbounded SELECT over a heavy table (messages carries ~84 MB of
 * email bodies) fails outright.
 */
import { and, asc, gt } from "drizzle-orm";
import { PgColumn } from "drizzle-orm/pg-core";
import { getDb, getClient } from "@/db";
import { backupRuns, type BackupRun } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { type Deadline } from "@/lib/runtime/deadline";

import {
  BackupError,
  DUMP_PAGE,
  SECRET_SETTINGS_KEYS,
  type TableInfo,
} from "./registry";
export function stripSecrets(name: string, rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (name !== "settings") return rows;
  return rows.filter((r) => !SECRET_SETTINGS_KEYS.has(String(r.key)));
}

/** Columns that physically exist per table (snake_case), read from the live DB.
 * Used to dump only real columns: naming a schema column the DB lacks — a
 * migration generated but not yet applied to this database — makes the whole
 * table's SELECT throw and sink its dump. Works identically on Neon + PGlite. */
export async function actualColumnsByTable(): Promise<Map<string, Set<string>>> {
  const { rows } = await getClient().query<{ table_name: string; column_name: string }>(
    "select table_name, column_name from information_schema.columns where table_schema = 'public'",
  );
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    let set = map.get(r.table_name);
    if (!set) map.set(r.table_name, (set = new Set()));
    set.add(r.column_name);
  }
  return map;
}

/** Dump one table (optionally only rows past a watermark) in bounded pages.
 * Single numeric PK → keyset pagination (covers every large table); composite
 * or text keys → stable-ordered OFFSET pages; keyless tables are tiny and go
 * in one query. Selects only `cols` (the schema columns that exist in this DB)
 * so schema-vs-DB drift can never sink a table's dump. */
export async function dumpTable(
  info: TableInfo,
  since: string | number | undefined,
  cols: TableInfo["columns"],
  // `afterPage` is a test seam for exercising cross-page behaviour deterministically
  // (e.g. a concurrent delete between pages); production never passes it.
  opts: { pageSize?: number; afterPage?: () => Promise<void>; budget?: Deadline } = {},
): Promise<Record<string, unknown>[]> {
  const pageSize = opts.pageSize ?? DUMP_PAGE;
  const db = await getDb();
  const tbl = info.table as unknown as Record<string, never>;
  // Explicit column selection (keyed by JS name, like select-all) restricted to
  // columns present in the DB. Identical to `.select()` when there's no drift.
  const selection: Record<string, PgColumn> = Object.fromEntries(
    cols.map((c) => [c.jsName, tbl[c.jsName] as PgColumn]),
  );

  let sinceWhere = undefined;
  if (since !== undefined && info.watermark) {
    const col = tbl[info.watermark.column];
    const value = info.watermark.kind === "date" ? new Date(String(since)) : Number(since);
    sinceWhere = gt(col, value);
  }

  // ANY single-column PK — numeric OR text — gets keyset pagination (WHERE key >
  // cursor). Text keys compare lexicographically, consistent with `ORDER BY key`.
  // Keyset is skip-safe: a row inserted or deleted below the cursor mid-dump can't
  // shift a later page (unlike OFFSET, which would drop or duplicate a row). Only
  // genuinely composite/keyless tables fall through to OFFSET, and those are small.
  const pkCol = info.pk.length === 1 ? info.columns.find((c) => c.jsName === info.pk[0]) : undefined;
  if (pkCol) {
    const col = tbl[pkCol.jsName];
    const out: Record<string, unknown>[] = [];
    let cursor: number | string | null = null;
    for (;;) {
      const where =
        cursor === null ? sinceWhere : sinceWhere ? and(sinceWhere, gt(col, cursor)) : gt(col, cursor);
      const page = (await db
        .select(selection)
        .from(info.table)
        .where(where)
        .orderBy(asc(col))
        .limit(pageSize)) as Record<string, unknown>[];
      out.push(...page);
      await opts.afterPage?.();
      if (page.length < pageSize) return out;
      // THROWS rather than returning a short table. Everywhere else in this app a
      // spent budget means "do less and resume next tick"; here it would mean an
      // archive that is missing rows while looking complete, and a restore from it
      // is silent data loss. Failing the run is the recoverable option.
      if (opts.budget?.expired()) {
        throw new BackupError(
          `Backup ran out of time part-way through "${info.name}" (${out.length} rows read). Nothing was uploaded — ` +
            `a partial table would restore as data loss. Retrying on the next scheduled run.`,
          504,
        );
      }
      cursor = page[page.length - 1][pkCol.jsName] as number | string;
    }
  }

  const orderCols = (info.pk.length ? info.pk : (info.conflictTarget ?? []))
    .map((p) => tbl[p])
    .filter(Boolean);
  if (!orderCols.length) {
    // No stable ordering key — such tables are tiny by construction.
    return (await db.select(selection).from(info.table).where(sinceWhere)) as Record<string, unknown>[];
  }
  // Composite key: no single cursor column, so stable-ordered OFFSET pages. These
  // tables are small (join/state rows), so the OFFSET skip window is negligible.
  const out: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = (await db
      .select(selection)
      .from(info.table)
      .where(sinceWhere)
      .orderBy(...orderCols.map((c) => asc(c)))
      .limit(pageSize)
      .offset(offset)) as Record<string, unknown>[];
    out.push(...page);
    await opts.afterPage?.();
    if (page.length < pageSize) return out;
    if (opts.budget?.expired()) {
      throw new BackupError(
        `Backup ran out of time part-way through "${info.name}" (${out.length} rows read). Nothing was uploaded — ` +
          `a partial table would restore as data loss. Retrying on the next scheduled run.`,
        504,
      );
    }
  }
}

export function rowWatermark(info: TableInfo, rows: Record<string, unknown>[]): string | number | undefined {
  if (!info.watermark || !rows.length) return undefined;
  const jsName = info.watermark.column;
  let max: string | number | undefined;
  for (const r of rows) {
    const v = r[jsName];
    const val = v instanceof Date ? v.toISOString() : (v as string | number | null);
    if (val == null) continue;
    if (max === undefined || val > max) max = val;
  }
  return max;
}

/** Latest successful run — its watermarks seed the next incremental. */
export async function lastSuccessfulRun(): Promise<BackupRun | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(backupRuns)
    .where(eq(backupRuns.status, "done"))
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  return row ?? null;
}
