/**
 * Backup engine (Super Admin → Backups) — dumps the CRM's system-of-record to
 * a gzipped JSON archive on Google Drive and restores it back by UPSERT.
 *
 * Scope: everything a re-sync cannot rebuild (notes, tasks, deals, messages,
 * calls, tags, automations, users, settings…). The WooCommerce mirror and all
 * computed analytics are EXCLUDED by default — they are rebuilt from the shop
 * with `pnpm backfill` / the cron pipeline, which keeps archives small enough
 * for serverless. SECURITY: the `credentials` settings row (API keys) is never
 * written to Drive; re-enter keys after a from-scratch rebuild.
 *
 * Dumps are KEYSET-PAGINATED (500 rows/query): one unbounded SELECT over the
 * neon-http driver fails outright on heavy tables (messages carries ~84 MB of
 * email bodies), so every table crosses the wire in bounded pages. A table
 * that still fails is isolated — the run is marked failed and admins notified,
 * but every other table lands in the (partial) archive.
 *
 * Integrity: each archive's sha256 is stored on the run and re-verified after
 * the Drive download before any restore. Retention: after a successful run,
 * archives older than the last KEEP_FULLS full backups are pruned from Drive.
 *
 * Restore = upsert by primary key: lost/damaged rows come back, rows created
 * after the backup are kept. Incrementals capture rows changed since the last
 * run (per-table updatedAt/createdAt/id watermarks); restoring a run replays
 * the chain (latest full + following incrementals up to the chosen run).
 */
import { gzipSync, gunzipSync } from "node:zlib";
import { brandFileSlug } from "@/lib/settings";
import { createHash } from "node:crypto";
import { sql, and, asc, gt, lt } from "drizzle-orm";
import { getTableConfig, PgColumn, PgTable } from "drizzle-orm/pg-core";
import { getDb, getClient } from "@/db";
import * as schema from "@/db/schema";
import { backupRuns, users, type BackupRun } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { notifySafe } from "@/lib/messaging/notify";
import { logError } from "@/lib/observability/error-log";
import { erasuresSince, gdprDelete, type ErasureRecord } from "@/lib/compliance/gdpr";
import { deadline, type Deadline } from "@/lib/runtime/deadline";
import { getDriveConfig, uploadFile, downloadFile, deleteFile, DriveError } from "./drive";
import { backupEncryptionAvailable, encryptBytes, decryptBytes, isEncryptedArchive } from "@/lib/crypto";

export class BackupError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "BackupError";
    this.status = status;
  }
}

/** Re-derivable tables (Woo mirror + computed analytics + transient state) —
 * excluded so archives stay small; `pnpm backfill` rebuilds them. */
const EXCLUDED = new Set([
  "woo_orders",
  "woo_order_items",
  "woo_products",
  "woo_customers",
  "woo_categories",
  "woo_product_categories",
  "customer_metrics",
  "customer_product_stats",
  "product_replenishment",
  "category_replenishment",
  "cohort_retention",
  "product_affinity",
  "segment_members",
  "omnisend_contacts",
  "omnisend_campaigns",
  "sync_state",
  "sync_runs",
  "connection_status",
  "backup_runs", // the backup log itself
]);

/** Settings rows whose values are secrets — never shipped to Drive. */
const SECRET_SETTINGS_KEYS = new Set(["credentials"]);

/** Parents first so FK constraints hold during restore. */
const RESTORE_ORDER = ["organizations", "projects", "users", "org_members"];

/** Rows per dump query — bounds the neon-http response size per page. */
const DUMP_PAGE = 500;

/** Postgres unique-violation (SQLSTATE 23505), however the driver surfaces it. */
function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: string; message?: string; cause?: { code?: string } } | null;
  return (
    x?.code === "23505" ||
    x?.cause?.code === "23505" ||
    /duplicate key value|unique constraint/i.test(x?.message ?? "")
  );
}

/** Successful full backups to keep; everything older is pruned from Drive. */
const KEEP_FULLS = 4;

interface TableInfo {
  name: string;
  table: PgTable;
  /** sqlName is the real (snake_case) column name; jsName the drizzle property. */
  columns: { sqlName: string; jsName: string; dataType: string }[];
  /** JS property names forming the PK (single or composite). */
  pk: string[];
  /** When the table has no PK but carries a UNIQUE index, its columns (JS names)
   * so restore can upsert on it instead of a bare INSERT that would throw. */
  conflictTarget: string[] | null;
  /** Watermark column (JS name) for incrementals (updatedAt > createdAt > serial id). */
  watermark: { column: string; kind: "date" | "number" } | null;
}

/** The db is configured with `casing: "snake_case"`, which drizzle applies at
 * query time to every auto-derived column name — getTableConfig still reports
 * the camelCase key, so raw SQL (excluded.…, setval) must convert it here. */
const snake = (s: string) => s.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());

/** Tables whose rows are insert-once and never updated after creation, so
 * `createdAt` / a numeric PK is a safe incremental watermark. For any other
 * table without an `updatedAt`, a row mutated after its checkpoint would be
 * missed by an incremental (createdAt/id don't advance on UPDATE) — those are
 * re-dumped in full each incremental instead. Keyset pagination is independent
 * of this, so re-dumping stays bounded. Only list genuinely append-only tables. */
const APPEND_ONLY_TABLES = new Set<string>(["audit_log", "tracking_events", "email_events", "gdpr_erasures"]);

let registry: TableInfo[] | null = null;

export function tableRegistry(): TableInfo[] {
  if (registry) return registry;
  const infos: TableInfo[] = [];
  for (const val of Object.values(schema)) {
    if (!(val instanceof PgTable)) continue;
    const cfg = getTableConfig(val);
    if (EXCLUDED.has(cfg.name)) continue;
    const columns = cfg.columns.map((c) => ({
      sqlName: c.keyAsName ? snake(c.name) : c.name,
      jsName: c.name,
      dataType: c.dataType,
    }));

    let pk = cfg.columns.filter((c) => c.primary).map((c) => c.name);
    if (!pk.length && cfg.primaryKeys.length) pk = cfg.primaryKeys[0].columns.map((c) => c.name);

    // No PK but a UNIQUE index (e.g. google_calendar_accounts on userId): use its
    // columns as the upsert target so restore doesn't fall back to a bare INSERT
    // that throws a unique violation and aborts the whole (untransacted) restore.
    let conflictTarget: string[] | null = null;
    if (!pk.length) {
      const uniq = cfg.indexes.find((ix) => ix.config.unique && ix.config.columns.length > 0);
      if (uniq) {
        const cols = uniq.config.columns.map((col) =>
          col && typeof col === "object" && "name" in col ? String((col as { name: string }).name) : null,
        );
        if (cols.every((n): n is string => !!n)) conflictTarget = cols;
      }
    }

    const byName = (n: string) => cfg.columns.find((c) => c.name === n);
    const appendOnly = APPEND_ONLY_TABLES.has(cfg.name);
    let watermark: TableInfo["watermark"] = null;
    if (byName("updatedAt")) watermark = { column: "updatedAt", kind: "date" };
    // createdAt / a numeric PK only advance on INSERT — trust them as an
    // incremental watermark only for append-only tables; any mutable table
    // without updatedAt re-dumps fully so post-insert edits aren't missed.
    else if (appendOnly && byName("createdAt")) watermark = { column: "createdAt", kind: "date" };
    else if (appendOnly && pk.length === 1 && byName(pk[0])?.dataType === "number") watermark = { column: pk[0], kind: "number" };

    infos.push({ name: cfg.name, table: val, columns, pk, conflictTarget, watermark });
  }
  // Restore parents first, everything else after in a stable order.
  infos.sort((a, b) => {
    const ai = RESTORE_ORDER.indexOf(a.name);
    const bi = RESTORE_ORDER.indexOf(b.name);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    return a.name.localeCompare(b.name);
  });
  registry = infos;
  return infos;
}

export interface Archive {
  version: 1;
  type: "full" | "incremental";
  createdAt: string;
  appCommit: string | null;
  /** Present when one or more tables failed to dump — the archive is usable
   * but incomplete; the run row records which tables are missing. */
  partial?: boolean;
  /** table → rows keyed by JS property names (Dates ISO-serialized). */
  tables: Record<string, Record<string, unknown>[]>;
}

/** sha256 hex of an archive's gzip bytes — stored on the run, verified on restore. */
export function archiveChecksum(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function stripSecrets(name: string, rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (name !== "settings") return rows;
  return rows.filter((r) => !SECRET_SETTINGS_KEYS.has(String(r.key)));
}

/** Columns that physically exist per table (snake_case), read from the live DB.
 * Used to dump only real columns: naming a schema column the DB lacks — a
 * migration generated but not yet applied to this database — makes the whole
 * table's SELECT throw and sink its dump. Works identically on Neon + PGlite. */
async function actualColumnsByTable(): Promise<Map<string, Set<string>>> {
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

function rowWatermark(info: TableInfo, rows: Record<string, unknown>[]): string | number | undefined {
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
async function lastSuccessfulRun(): Promise<BackupRun | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(backupRuns)
    .where(eq(backupRuns.status, "done"))
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  return row ?? null;
}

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

/** Alert every active admin + the error log — a silent backup failure defeats
 * the whole point of backups. Best-effort: alerting never masks the failure. */
async function notifyBackupFailure(runId: number, message: string): Promise<void> {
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

/** Revive JSON values into what drizzle insert expects (Dates from ISO). */
function reviveRow(info: TableInfo, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of info.columns) {
    if (!(c.jsName in row)) continue; // column added after this backup → default
    const v = row[c.jsName];
    out[c.jsName] = c.dataType === "date" && typeof v === "string" ? new Date(v) : v;
  }
  return out;
}

const CHUNK = 500;

/** Upsert one table's rows from an archive. Returns rows applied. */
async function restoreTable(info: TableInfo, rows: Record<string, unknown>[]): Promise<number> {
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
async function loadArchive(run: BackupRun): Promise<Archive> {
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
  const registry = new Map(tableRegistry().map((t) => [t.name, t]));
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
function chainSnapshotTime(chain: BackupRun[]): Date {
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
