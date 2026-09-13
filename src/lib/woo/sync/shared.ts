/**
 * Shared building blocks of the WooCommerce sync: page iteration, the
 * per-entity checkpoints, and the small value normalisers every entity uses.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { getTableColumns, sql, eq, type SQL, type Table } from "drizzle-orm";
import { type DB } from "@/db";
import { getSyncHistoryMonths } from "@/lib/settings";
import { syncState } from "@/db/schema";
import { wooGet } from "../client";

export const PER_PAGE = 100;
/**
 * Re-pull a generous window before the last checkpoint on every incremental.
 * WooCommerce applies the store's local timezone offset to `modified_after`
 * even when `dates_are_gmt=true` — up to +1h during British Summer Time — so a
 * checkpoint-minus-a-few-seconds cutoff silently strands every order modified
 * in that ~1h band. Re-fetching the last day each tick can't strand anything
 * inside a &lt;1-day skew, and the upserts are idempotent so the extra rows are
 * free. Order volume in a day is small (a couple of API pages).
 */
export const LOOKBACK_MS = 25 * 60 * 60 * 1000; // 25 hours

export type SyncType = "full" | "incremental";

export interface EntityStat {
  fetched: number;
  upserted: number;
  pages: number;
}

export interface SyncResult {
  runId: number;
  type: SyncType;
  status: "success" | "error";
  durationMs: number;
  entities: Partial<Record<"categories" | "products" | "customers" | "orders" | "reconcile" | "reconcileFull", EntityStat>>;
  error?: string;
}

/** Parse a WooCommerce GMT timestamp (no tz suffix) as UTC. */
export function gmt(s?: string | null): Date | null {
  if (!s) return null;
  const hasTz = /(Z|[+-]\d\d:?\d\d)$/.test(s);
  const d = new Date(hasTz ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function norm(email?: string | null): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.length ? e : null;
}

/** Coerce WooCommerce numeric strings to null when empty — numeric columns reject "". */
export function numStr(v: unknown): string | null {
  if (v == null) return null;
  const t = String(v).trim();
  return t === "" ? null : t;
}

/** Postgres jsonb rejects the NUL character; strip null bytes from the raw payload. */
export function cleanRaw<T>(obj: T): T {
  const s = JSON.stringify(obj);
  return s.includes("\\u0000") ? (JSON.parse(s.replace(/\\u0000/g, "")) as T) : obj;
}

/** Start date for the order backfill window; undefined = all history. */
export async function historyWindowStart(): Promise<Date | undefined> {
  const months = await getSyncHistoryMonths();
  if (!months) return undefined;
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d;
}

/**
 * Columns are camelCase keys mapped to snake_case via the casing config. Mirror
 * drizzle's snake_case conversion so `excluded.<col>` references the real column
 * name (column.name holds the camelCase key, which is wrong for EXCLUDED refs).
 */
export function toSnakeCase(input: string): string {
  const words =
    input.replace(/['’]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? [];
  return words.map((w) => w.toLowerCase()).join("_");
}

/** Build a drizzle onConflict `set` that copies every non-key column from EXCLUDED. */
export function setAllExcept(
  table: Table,
  exceptKeys: string[],
): Record<string, SQL> {
  const cols = getTableColumns(table);
  const out: Record<string, SQL> = {};
  for (const key of Object.keys(cols)) {
    if (exceptKeys.includes(key)) continue;
    out[key] = sql`excluded.${sql.identifier(toSnakeCase(key))}`;
  }
  return out;
}

/** Page through a WooCommerce collection ordered by id (stable across writes).
 * Callers may override `orderby` via params (the incremental orders pass uses
 * `modified` so its checkpoint stays monotone with progress — audit W5). */
export async function* paginate<T>(
  resource: string,
  params: Record<string, string | number | boolean | undefined>,
): AsyncGenerator<T[]> {
  let page = 1;
  let totalPages = 1;
  do {
    const res = await wooGet<T>(resource, {
      per_page: PER_PAGE,
      orderby: "id",
      order: "asc",
      ...params,
      page,
    });
    totalPages = res.totalPages || 1;
    // A proxy/CDN stripping x-wp-totalpages used to collapse the whole sync to
    // page 1 (audit W11). With no header, a FULL page means "assume more" — the
    // first short page terminates the loop.
    if (!res.hasTotalPages && res.data.length === PER_PAGE && totalPages <= page) totalPages = page + 1;
    yield res.data;
    page += 1;
  } while (page <= totalPages);
}

export async function getCheckpoint(db: DB, entity: string): Promise<Date | undefined> {
  const [row] = await db.select().from(syncState).where(eq(syncState.entity, entity));
  if (!row?.lastModified) return undefined;
  return new Date(row.lastModified.getTime() - LOOKBACK_MS);
}

export async function bumpState(
  db: DB,
  entity: string,
  maxModified: Date | null,
  count: number,
): Promise<void> {
  const [existing] = await db.select().from(syncState).where(eq(syncState.entity, entity));
  const lastModified = maxModified ?? existing?.lastModified ?? null;
  const totalSynced = (existing?.totalSynced ?? 0) + count;
  const now = new Date();
  await db
    .insert(syncState)
    .values({ entity, lastModified, lastSyncedAt: now, totalSynced })
    .onConflictDoUpdate({
      target: syncState.entity,
      set: { lastModified, lastSyncedAt: now, totalSynced },
    });
}

export function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}
