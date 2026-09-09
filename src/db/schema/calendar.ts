import {
  pgTable,
  integer,
  text,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { ts, projectScope } from "./_core";

/** First-class calendar events (meetings/calls) — beyond the derived
 * task/deal/automation dates the calendar already aggregates. */
export const calendarEvents = pgTable(
  "calendar_events",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    title: text().notNull(),
    kind: text().notNull().default("meeting"), // meeting | call | visit | other
    customerKey: text(),
    ownerId: integer(), // assigned user (defaults to creator)
    startsAt: ts().notNull(),
    endsAt: ts(),
    location: text(),
    notes: text(),
    visibility: text().notNull().default("shared"), // shared (team-visible) | private (owner/creator + admin only)
    source: text().notNull().default("crm"), // crm | google (synced from Google Calendar)
    googleEventId: text(), // the Google Calendar event id for synced events (dedup key)
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("calendar_events_starts_idx").on(t.startsAt),
    index("calendar_events_customer_idx").on(t.customerKey),
    index("calendar_events_owner_idx").on(t.ownerId),
    // Unique per (google event, owner) so the two-way sync can upsert instead of
    // blind-insert — prevents duplicate CRM rows for the same Google event.
    // googleEventId is nullable; NULLs are distinct, so CRM-origin events not yet
    // pushed (googleEventId null) never collide.
    uniqueIndex("calendar_events_gevent_owner_uq").on(t.googleEventId, t.ownerId),
  ],
);

/** Per-user Google Calendar OAuth connection (two-way sync). One row per user;
 * refresh/access tokens are encrypted at rest (AES-256-GCM via lib/crypto). */
export const googleCalendarAccounts = pgTable(
  "google_calendar_accounts",
  {
    ...projectScope(),
    userId: integer().notNull(),
    googleEmail: text(),
    refreshTokenEnc: text().notNull(),
    accessTokenEnc: text(),
    accessTokenExpiresAt: ts(),
    calendarId: text().notNull().default("primary"),
    syncToken: text(), // incremental pull cursor from Google
    lastSyncedAt: ts(),
    lastError: text(),
    active: boolean().notNull().default(true),
    /** Space-separated OAuth scopes Google actually granted — used to tell whether
     * this connection can reach Tasks (or needs a reconnect to add the scope). */
    scopes: text(),
    /** Google Tasks two-way sync — opt-in per user (off by default). */
    tasksSync: boolean().notNull().default(false),
    taskListId: text(), // the Google Tasks list CRM tasks sync into ("Roveki CRM")
    tasksSyncedAt: ts(),
    tasksSyncError: text(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("gcal_accounts_user_idx").on(t.userId)],
);

export type GoogleCalendarAccount = typeof googleCalendarAccounts.$inferSelect;
export type CalendarEventRow = typeof calendarEvents.$inferSelect;
