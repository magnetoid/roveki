/**
 * What gets backed up and what never does: the table registry built from the
 * drizzle schema, the exclusion lists, the archive shape, and its checksum.
 */
import { createHash } from "node:crypto";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";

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
export const EXCLUDED = new Set([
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
export const SECRET_SETTINGS_KEYS = new Set(["credentials"]);

/** Parents first so FK constraints hold during restore. */
export const RESTORE_ORDER = ["organizations", "projects", "users", "org_members"];

/** Rows per dump query — bounds the neon-http response size per page. */
export const DUMP_PAGE = 500;

/** Postgres unique-violation (SQLSTATE 23505), however the driver surfaces it. */
export function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: string; message?: string; cause?: { code?: string } } | null;
  return (
    x?.code === "23505" ||
    x?.cause?.code === "23505" ||
    /duplicate key value|unique constraint/i.test(x?.message ?? "")
  );
}

/** Successful full backups to keep; everything older is pruned from Drive. */
export const KEEP_FULLS = 4;

export interface TableInfo {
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
export const snake = (s: string) => s.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());

/** Tables whose rows are insert-once and never updated after creation, so
 * `createdAt` / a numeric PK is a safe incremental watermark. For any other
 * table without an `updatedAt`, a row mutated after its checkpoint would be
 * missed by an incremental (createdAt/id don't advance on UPDATE) — those are
 * re-dumped in full each incremental instead. Keyset pagination is independent
 * of this, so re-dumping stays bounded. Only list genuinely append-only tables. */
export const APPEND_ONLY_TABLES = new Set<string>(["audit_log", "tracking_events", "email_events", "gdpr_erasures"]);

export let registry: TableInfo[] | null = null;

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
