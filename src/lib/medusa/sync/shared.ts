/**
 * Shared building blocks of the Medusa sync: page iteration, the per-entity
 * checkpoints, and the value normalisers the entities share.
 *
 * Deliberately a package from the first commit rather than one file that grows
 * into one (ADR 0025) — the WooCommerce sync reached 1,393 lines before it was
 * cut, and the seams here are the same ones.
 */
import { eq } from "drizzle-orm";
import { type DB } from "@/db";
import { medusaSyncState } from "@/db/schema";
import { medusaGet, type MedusaAddressRaw, type MedusaGetBudget } from "../client";

export const PAGE_SIZE = 100;

/**
 * Re-pull a window before the last checkpoint on every incremental.
 *
 * Medusa's `updated_at` is a real UTC timestamp, so there is no timezone skew
 * to absorb the way WooCommerce's `modified_after` needs. The overlap is for
 * clock drift between the store and this app, and for rows written inside the
 * same second the last run finished. An hour is generous for both, and the
 * upserts are idempotent so re-reading costs only the request.
 */
export const LOOKBACK_MS = 60 * 60 * 1000; // 1 hour

export type SyncType = "full" | "incremental";

export interface EntityStat {
  fetched: number;
  upserted: number;
  pages: number;
}

export interface SyncResult {
  type: SyncType;
  status: "success" | "error";
  durationMs: number;
  entities: Partial<Record<"products" | "customers" | "orders", EntityStat>>;
  error?: string;
}

/** Parse a Medusa ISO-8601 timestamp. */
export function at(s?: string | null): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function norm(email?: string | null): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.length ? e : null;
}

/**
 * Medusa v2 money → the mirror's numeric column, as a string.
 *
 * v2 serialises amounts in the currency's MAJOR unit (10.5 is ten pounds
 * fifty), unlike v1 which used integer minor units. The mirror stores major
 * units too — WooCommerce sends "10.50" — so this is a formatting step, not a
 * conversion, and the one thing it must not do is silently turn an absent
 * amount into zero: a missing total and a zero total mean different things to
 * every metric downstream.
 */
export function amount(v: number | null | undefined): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  return v.toFixed(4);
}

/** Medusa's `status` plus its payment/fulfilment states, folded into the one
 * status string the mirror and every screen above it read. A cancelled order is
 * cancelled whatever else is true of it; otherwise payment leads, because that
 * is what revenue keys off. */
export function orderStatus(o: {
  status?: string | null;
  payment_status?: string | null;
  fulfillment_status?: string | null;
  canceled_at?: string | null;
}): string {
  if (o.canceled_at || o.status === "canceled") return "cancelled";
  if (o.payment_status === "refunded") return "refunded";
  if (o.payment_status === "partially_refunded") return "partially-refunded";
  if (o.fulfillment_status === "fulfilled" || o.fulfillment_status === "delivered") return "completed";
  if (o.payment_status === "captured") return "processing";
  if (o.payment_status === "authorized") return "on-hold";
  if (o.status === "pending" || o.payment_status === "not_paid") return "pending";
  return o.status ?? "pending";
}

/** Medusa address → the shape the mirror's `shipping` jsonb already holds. */
export function address(a?: MedusaAddressRaw | null): Record<string, string> | null {
  if (!a) return null;
  const out: Record<string, string> = {};
  const put = (k: string, v: string | null | undefined) => {
    const t = v?.trim();
    if (t) out[k] = t;
  };
  put("first_name", a.first_name);
  put("last_name", a.last_name);
  put("company", a.company);
  put("address_1", a.address_1);
  put("address_2", a.address_2);
  put("city", a.city);
  put("state", a.province);
  put("postcode", a.postal_code);
  put("country", a.country_code?.toUpperCase());
  put("phone", a.phone);
  return Object.keys(out).length ? out : null;
}

export function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * Page through a Medusa Admin collection.
 *
 * Ordered by `id` so the window is stable while the store is being written to;
 * the incremental passes override `order` with `updated_at` so their checkpoint
 * stays monotone with progress. Bounded by the `count` the body reports, which
 * — unlike WooCommerce's pagination header — no proxy can strip, so there is no
 * fallback inference to get wrong here.
 */
export async function* paginate<T>(
  resource: string,
  key: string,
  params: Record<string, string | number | boolean | undefined> = {},
  budget: MedusaGetBudget = {},
): AsyncGenerator<T[]> {
  let offset = 0;
  let count = Infinity;
  do {
    const res = await medusaGet<T>(resource, key, { limit: PAGE_SIZE, order: "id", ...params, offset }, budget);
    count = res.count;
    yield res.data;
    if (res.data.length === 0) break;
    offset += res.data.length;
  } while (offset < count);
}

export async function getCheckpoint(db: DB, entity: string): Promise<Date | undefined> {
  const [row] = await db.select().from(medusaSyncState).where(eq(medusaSyncState.entity, entity));
  if (!row?.lastSyncedAt) return undefined;
  return new Date(row.lastSyncedAt.getTime() - LOOKBACK_MS);
}

export async function bumpState(db: DB, entity: string, lastSeen: Date | null, count: number): Promise<void> {
  const [existing] = await db.select().from(medusaSyncState).where(eq(medusaSyncState.entity, entity));
  const lastSyncedAt = lastSeen ?? existing?.lastSyncedAt ?? null;
  const now = new Date();
  await db
    .insert(medusaSyncState)
    .values({ entity, lastSyncedAt, lastCount: count, updatedAt: now })
    .onConflictDoUpdate({
      target: medusaSyncState.entity,
      set: { lastSyncedAt, lastCount: count, updatedAt: now },
    });
}
