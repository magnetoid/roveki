// src/lib/gcal/sync.ts
//
// Two-way Google Calendar sync for one user.
//  - PULL  Google → CRM: incremental via syncToken (falls back to a time-window
//          full sync; handles cancellations and 410 token-expiry). Imported
//          events are owned by the user and PRIVATE by default.
//  - PUSH  CRM → Google: CRM-origin events the user owns are inserted into
//          Google (new) or patched (changed since the last sync). Google-origin
//          events are never pushed back.
// Delete-propagation of CRM→Google is out of scope for this version.
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { calendarEvents } from "@/db/schema";
import { getGcalAccount, getValidAccessToken, setSyncState, hasCalendarScope } from "./accounts";
import { listEvents, insertEvent, patchEvent, GcalError, type GEvent, type EventsListResponse } from "./client";

/** Per-event data problem (Google rejected THIS event) vs a systemic failure.
 * 401 (auth), 429 (rate) and 5xx affect every subsequent call — stop the run;
 * other 4xx are this event's own malformed data — skip it and keep pushing
 * (audit E5: one poison event used to head-of-line block every later push). */
function isPoisonEvent(e: unknown): boolean {
  return e instanceof GcalError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429;
}

function parseGDate(dt?: { dateTime?: string; date?: string }): Date | null {
  const s = dt?.dateTime || dt?.date;
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface SyncResult {
  pulled: number;
  deleted: number;
  pushed: number;
}

export async function syncUserCalendar(userId: number): Promise<SyncResult> {
  const account = await getGcalAccount(userId);
  if (!account || !account.active) throw new GcalError("Google Calendar is not connected.", 400);
  // A Gmail-only connect populates this same row without the Calendar scope; syncing
  // it just 403s on every call. Skip cleanly and tell the user to reconnect Calendar.
  if (!hasCalendarScope(account)) {
    const msg = "This Google connection is authorized for Mail only — reconnect Google Calendar to enable calendar sync.";
    // Only write when it changed — the cron runs this every tick for Mail-only
    // accounts, and re-stamping the same error each run is a pointless write.
    if (account.lastError !== msg) await setSyncState(userId, { lastError: msg });
    return { pulled: 0, deleted: 0, pushed: 0 };
  }
  const token = await getValidAccessToken(account);
  const db = await getDb();
  const calId = account.calendarId;
  // Watermark the run by its START, not its end: an event edited mid-run then has
  // updatedAt >= this and is picked up next run (an end-time watermark would skip
  // it forever — same reasoning as gtasks/sync.ts).
  const startedAt = new Date();
  let pulled = 0;
  let deleted = 0;
  let pushed = 0;

  // ---- PULL: Google → CRM ----
  let syncToken: string | null = account.syncToken;
  let pageToken: string | undefined;
  let newSyncToken: string | null = null;
  const timeMin = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const timeMax = new Date(Date.now() + 180 * 86_400_000).toISOString();

  // Large calendars: the guard must OUTLAST the initial full-window sync —
  // nextSyncToken only arrives on the LAST page, so a cap below the page count
  // meant the token was never earned and every run restarted from page 1
  // forever (audit E9). 100 pages ≈ 25k events; a calendar beyond that gets an
  // explicit error below instead of a silent loop.
  let exhausted = true;
  for (let guard = 0; guard < 100; guard++) {
    let resp: EventsListResponse;
    try {
      resp = await listEvents(token, calId, {
        syncToken,
        timeMin: syncToken ? undefined : timeMin,
        timeMax: syncToken ? undefined : timeMax,
        pageToken,
      });
    } catch (e) {
      if (e instanceof GcalError && e.status === 410) {
        // Sync token expired → restart a full window sync once.
        syncToken = null;
        pageToken = undefined;
        continue;
      }
      throw e;
    }

    for (const g of resp.items ?? []) {
      if (!g.id) continue;
      if (g.status === "cancelled") {
        const del = await db
          .delete(calendarEvents)
          .where(and(eq(calendarEvents.googleEventId, g.id), eq(calendarEvents.ownerId, userId), eq(calendarEvents.source, "google")))
          .returning({ id: calendarEvents.id });
        deleted += del.length;
        continue;
      }
      const startsAt = parseGDate(g.start);
      if (!startsAt) continue;
      const row = {
        title: g.summary || "(no title)",
        kind: "meeting",
        startsAt,
        endsAt: parseGDate(g.end),
        location: g.location ?? null,
        notes: g.description ?? null,
        ownerId: userId,
        createdBy: userId,
        source: "google",
        googleEventId: g.id,
        visibility: "private",
        updatedAt: new Date(),
      };
      const [existing] = await db
        .select({ id: calendarEvents.id, source: calendarEvents.source })
        .from(calendarEvents)
        .where(and(eq(calendarEvents.googleEventId, g.id), eq(calendarEvents.ownerId, userId)))
        .limit(1);
      if (existing) {
        // A CRM-origin event we pushed to Google echoes back in the incremental
        // feed. Never convert it to a google-owned/private row: that would stop
        // PUSH (which selects source='crm') from ever patching it again and would
        // flip a shared event to private. CRM owns its own events; skip it.
        if (existing.source === "crm") continue;
        await db.update(calendarEvents).set(row).where(eq(calendarEvents.id, existing.id));
      } else {
        // Upsert on (googleEventId, ownerId) so a concurrent run (or a retry after
        // a mid-operation failure) can't create a duplicate CRM row for the event.
        await db
          .insert(calendarEvents)
          .values(row)
          .onConflictDoUpdate({ target: [calendarEvents.googleEventId, calendarEvents.ownerId], set: row });
      }
      pulled += 1;
    }

    if (resp.nextPageToken) {
      pageToken = resp.nextPageToken;
      continue;
    }
    newSyncToken = resp.nextSyncToken ?? null;
    exhausted = false;
    break;
  }
  if (exhausted && !newSyncToken) {
    // The window has more pages than the guard allows — surface it rather than
    // silently re-pulling from page 1 on every run (the upserts above are
    // idempotent, so the partial pull did no harm).
    await setSyncState(userId, {
      lastError: "Calendar too large to finish the initial sync window — contact support to raise the page budget.",
    });
  }

  // ---- PUSH: CRM → Google ----
  const lastSync = account.lastSyncedAt;
  const toPush = await db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.source, "crm"),
        eq(calendarEvents.ownerId, userId),
        gt(calendarEvents.startsAt, new Date(Date.now() - 30 * 86_400_000)),
      ),
    );
  let pushError: unknown = null;
  for (const e of toPush) {
    const body: Partial<GEvent> = {
      summary: e.title,
      description: e.notes ?? undefined,
      location: e.location ?? undefined,
      start: { dateTime: e.startsAt.toISOString() },
      end: { dateTime: (e.endsAt ?? new Date(e.startsAt.getTime() + 30 * 60_000)).toISOString() },
    };
    try {
      if (!e.googleEventId) {
        // Give the new Google event a DETERMINISTIC id derived from the CRM row
        // (base32hex: a-v + digits, ≥5 chars). This makes the insert idempotent —
        // a crash between the insert and the id-save, or a concurrent sync run,
        // re-inserts the SAME id and Google answers 409 instead of creating a
        // duplicate; we adopt it (audit #7).
        const eventId = `crmev${e.id}`;
        let g: GEvent;
        try {
          g = await insertEvent(token, calId, { ...body, id: eventId });
        } catch (err) {
          if (err instanceof GcalError && err.status === 409) g = { id: eventId } as GEvent;
          else throw err;
        }
        await db.update(calendarEvents).set({ googleEventId: g.id ?? eventId }).where(eq(calendarEvents.id, e.id));
        pushed += 1;
      } else if (lastSync && e.updatedAt && e.updatedAt.getTime() > lastSync.getTime()) {
        // Direct call, NOT fire-and-forget: a swallowed patch + an advanced
        // watermark meant a CRM edit silently never reached Google (audit E6).
        await patchEvent(token, calId, e.googleEventId, body);
        pushed += 1;
      }
    } catch (err) {
      // One event's own malformed data (4xx bar 401/429) must not head-of-line
      // block every LATER event (audit E5) — record the first, skip it, keep
      // pushing. Systemic failures (auth, rate limit, 5xx) stop the run: they'd
      // fail every call, and the PULL's sync token is already earned above.
      if (isPoisonEvent(err)) {
        pushError ??= err;
        continue;
      }
      pushError = err;
      break;
    }
  }

  await setSyncState(userId, {
    // Always persist the pull's cursor so incremental sync stays engaged.
    syncToken: newSyncToken ?? account.syncToken,
    // On a push failure keep the previous push watermark so unpushed edits retry.
    lastSyncedAt: pushError ? (account.lastSyncedAt ?? startedAt) : startedAt,
    lastError: pushError ? String(pushError) : null,
  });
  if (pushError) throw pushError; // let the caller/error-log see it — state is already saved
  return { pulled, deleted, pushed };
}
