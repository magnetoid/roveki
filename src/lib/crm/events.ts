/**
 * First-class calendar events (meetings/calls/visits) — CRUD helpers over the
 * `calendar_events` table plus the windowed read the /calendar feed uses.
 * Unlike the derived task/deal/automation dates, these are user-created rows.
 */
import { and, eq, gte, lt, or } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { calendarEvents, type CalendarEventRow } from "@/db/schema";

export const EVENT_KINDS = ["meeting", "call", "visit", "other"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const normalizeVisibility = (v: string | undefined) => (v === "private" ? "private" : "shared");

/** Who is looking — controls which private events are returned. */
export interface EventViewer {
  userId: number;
  isAdmin: boolean;
  /** The viewer's role. Used to decide whether pipeline data may be shown at
   * all — /pipeline and /deals/[id] are `sales`+, but the calendar and notes
   * pages carry no minimum and a `support` seat reaches both. */
  role?: string;
}

export interface EventInput {
  title?: string;
  kind?: string;
  customerKey?: string | null;
  ownerId?: number | null;
  startsAt?: string | Date | null;
  endsAt?: string | Date | null;
  location?: string | null;
  notes?: string | null;
  visibility?: string;
}

/** Parse a date-ish value; returns null for missing/invalid. */
function asDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export class EventValidationError extends Error {}

/** Validated create. Throws EventValidationError with a user-facing message. */
export async function createEvent(input: EventInput, createdBy: number): Promise<CalendarEventRow> {
  const title = String(input.title ?? "").trim();
  if (!title) throw new EventValidationError("Event title is required.");
  const kind = input.kind && (EVENT_KINDS as readonly string[]).includes(input.kind) ? input.kind : "meeting";
  const startsAt = asDate(input.startsAt);
  if (!startsAt) throw new EventValidationError("A valid start date/time is required.");
  const endsAt = asDate(input.endsAt);
  if (input.endsAt && !endsAt) throw new EventValidationError("End date/time is invalid.");
  if (endsAt && endsAt.getTime() < startsAt.getTime()) {
    throw new EventValidationError("End must be at or after the start.");
  }

  const db = await getDb();
  const [row] = await db
    .insert(calendarEvents)
    .values({
      title,
      kind,
      customerKey: input.customerKey?.trim().toLowerCase() || null,
      ownerId: input.ownerId ?? createdBy,
      startsAt,
      endsAt,
      location: input.location?.trim() || null,
      notes: input.notes?.trim() || null,
      visibility: normalizeVisibility(input.visibility),
      createdBy,
    })
    .returning();
  return row;
}

/** Partial update — only the provided keys change. Returns the updated row or null. */
export async function updateEvent(id: number, input: EventInput): Promise<CalendarEventRow | null> {
  const db = await getDb();
  const [existing] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).limit(1);
  if (!existing) return null;

  const set: Partial<typeof calendarEvents.$inferInsert> = { updatedAt: new Date() };
  if (input.title !== undefined) {
    const title = String(input.title ?? "").trim();
    if (!title) throw new EventValidationError("Event title is required.");
    set.title = title;
  }
  if (input.kind !== undefined && input.kind && (EVENT_KINDS as readonly string[]).includes(input.kind)) {
    set.kind = input.kind;
  }
  if (input.customerKey !== undefined) set.customerKey = input.customerKey?.trim().toLowerCase() || null;
  if (input.ownerId !== undefined) set.ownerId = input.ownerId ?? null;
  if (input.visibility !== undefined) set.visibility = normalizeVisibility(input.visibility);
  if (input.location !== undefined) set.location = input.location?.trim() || null;
  if (input.notes !== undefined) set.notes = input.notes?.trim() || null;
  if (input.startsAt !== undefined) {
    const d = asDate(input.startsAt);
    if (!d) throw new EventValidationError("A valid start date/time is required.");
    set.startsAt = d;
  }
  if (input.endsAt !== undefined) {
    const d = asDate(input.endsAt);
    if (input.endsAt && !d) throw new EventValidationError("End date/time is invalid.");
    set.endsAt = d;
  }
  const starts = set.startsAt ?? existing.startsAt;
  const ends = set.endsAt !== undefined ? set.endsAt : existing.endsAt;
  if (ends && starts && ends.getTime() < starts.getTime()) {
    throw new EventValidationError("End must be at or after the start.");
  }

  const [updated] = await db.update(calendarEvents).set(set).where(eq(calendarEvents.id, id)).returning();
  return updated ?? null;
}

export async function getEvent(id: number): Promise<CalendarEventRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).limit(1);
  return row ?? null;
}

export async function deleteEvent(id: number): Promise<boolean> {
  const db = await getDb();
  const rows = await db.delete(calendarEvents).where(eq(calendarEvents.id, id)).returning({ id: calendarEvents.id });
  return rows.length > 0;
}

export interface EventListItem extends CalendarEventRow {
  customerName: string | null;
}

/**
 * Events starting inside [from, to). Two independent filters:
 *  - `viewer` enforces privacy: private events are only returned to their
 *    owner/creator (or an admin). Omit the viewer and only shared events return
 *    (the safe, non-leaking default for background callers).
 *  - `scopeToUser` is a personal-view narrowing (owner/creator = that user),
 *    used by the "my events only" toggle — separate from privacy.
 */
export async function listEventsBetween(
  from: Date,
  to: Date,
  opts: { viewer?: EventViewer; scopeToUser?: number; onlyShared?: boolean } = {},
): Promise<EventListItem[]> {
  const db = await getDb();
  const conds = [and(gte(calendarEvents.startsAt, from), lt(calendarEvents.startsAt, to))];

  // Privacy: admins see all; a viewer sees shared + their own private; no viewer
  // sees shared only. `onlyShared` (the "Shared" calendar view) forces the
  // shared-team calendar for everyone, regardless of who is viewing.
  if (opts.onlyShared) {
    conds.push(eq(calendarEvents.visibility, "shared"));
  } else if (!opts.viewer) {
    conds.push(eq(calendarEvents.visibility, "shared"));
  } else if (!opts.viewer.isAdmin) {
    conds.push(
      or(
        eq(calendarEvents.visibility, "shared"),
        eq(calendarEvents.ownerId, opts.viewer.userId),
        eq(calendarEvents.createdBy, opts.viewer.userId),
      )!,
    );
  }
  if (opts.scopeToUser != null) {
    conds.push(or(eq(calendarEvents.ownerId, opts.scopeToUser), eq(calendarEvents.createdBy, opts.scopeToUser))!);
  }
  const rows = await db.select().from(calendarEvents).where(and(...conds)).orderBy(calendarEvents.startsAt);

  // Resolve customer display names in one query (best-effort).
  const keys = [...new Set(rows.map((r) => r.customerKey).filter((k): k is string => Boolean(k)))];
  const names = new Map<string, string>();
  if (keys.length) {
    const { rows: nameRows } = await getClient().query<{ customer_key: string; name: string | null }>(
      `select customer_key, nullif(trim(coalesce(first_name,'')||' '||coalesce(last_name,'')),'') as name
         from customer_metrics where customer_key = any($1)`,
      [keys],
    );
    for (const r of nameRows) if (r.name) names.set(r.customer_key, r.name);
  }
  return rows.map((r) => ({ ...r, customerName: r.customerKey ? (names.get(r.customerKey) ?? r.customerKey) : null }));
}
