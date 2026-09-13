import {
  pgTable,
  integer,
  text,
  numeric,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { FeedbackContext } from "@/lib/feedback/types";
import type { PlaybookItem } from "@/lib/ai-playbook/types";
import { ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Operational                                                        */
/* ------------------------------------------------------------------ */

export const syncRuns = pgTable(
  "sync_runs",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    type: text().notNull(), // full | incremental | recompute | push | pipeline
    status: text().notNull().default("running"), // running | success | error | partial
    trigger: text(), // manual | scheduled
    startedAt: ts().defaultNow(),
    finishedAt: ts(),
    durationMs: integer(),
    stats: jsonb(),
    error: text(),
  },
  (t) => [index().on(t.startedAt), index().on(t.type)],
);

export const syncState = pgTable("sync_state", {
  ...projectScope(),
  entity: text().primaryKey(), // orders | customers | products | categories | omnisend_consent
  lastModified: ts(), // high-water mark for modified_after
  lastSyncedAt: ts(),
  totalSynced: integer().notNull().default(0),
  /**
   * Opaque resume cursor for sources that paginate by token rather than by
   * timestamp (Omnisend's `after`).
   *
   * Without one, a step that runs out of its time budget restarts from page 1
   * on the next tick and can never reach the tail — so on a list big enough to
   * need a budget, the last pages are never read at all. For the consent
   * refresh that means an unsubscribe near the end of the list stays invisible
   * indefinitely, which is the exact thing the step exists to prevent.
   * NULL means "start from the beginning".
   */
  cursor: text(),
  /**
   * The NEWEST time work was marked outstanding, where `lastModified` is the
   * oldest.
   *
   * Both are needed and they answer different questions. `lastModified` is
   * pinned to the earliest pending moment so the backlog's AGE is visible and a
   * burst doesn't keep pushing it forward. But that makes it useless for
   * deciding when the backlog is cleared: a recompute finishing would compare
   * against a timestamp from before it started and conclude it had covered
   * everything — including an order that arrived mid-run, which its reads had
   * already passed. That order's intent was then deleted, and nothing
   * recomputed it until an unrelated later order or the 02:00 cron.
   */
  lastMarkedAt: ts(),
});

/**
 * Order pushes that arrived while a full sync held the write lock. The plugin
 * pushes non-blocking and never reads our response, so it cannot retry for us —
 * without this queue a payment landing mid-sync stayed 'pending' in the mirror
 * (and missing from every paid-status figure) until the next nightly pull.
 * Drained as soon as the sync releases the lock.
 */
export const wooPushBacklog = pgTable("woo_push_backlog", {
  ...projectScope(),
  orderId: integer().primaryKey(),
  createdAt: ts().defaultNow(),
  /** Retries so far. A row that keeps climbing is a dead letter, not a blip —
   * the drain stops taking it and an admin can see it instead. */
  attempts: integer().notNull().default(0),
  /** Why the last attempt failed (null when it was only lock contention). */
  lastError: text(),
  /** Backs off a failing id so it stops consuming every drain's budget ahead of
   * ids that would succeed. */
  nextRetryAt: ts(),
});

export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb(),
  updatedAt: ts().defaultNow(),
});

export const connectionStatus = pgTable("connection_status", {
  connection: text().primaryKey(), // woocommerce | omnisend_write | omnisend_read
  ok: boolean(),
  latencyMs: integer(),
  message: text(),
  detail: jsonb(),
  checkedAt: ts(),
});

/** Website behaviour events from the tracking snippet (page/product/cart/checkout
 * + popup impressions/clicks). Matched to a customer by identified email. */
export const trackingEvents = pgTable(
  "tracking_events",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    visitorId: text(), // anonymous client id (localStorage)
    customerKey: text(), // normalized email if identified
    type: text().notNull(), // pageview | product_view | add_to_cart | checkout | popup_shown | popup_clicked | custom
    url: text(),
    path: text(),
    productId: integer(),
    value: numeric({ precision: 14, scale: 4 }),
    name: text(), // product name / event name / popup id
    referrer: text(),
    meta: jsonb(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("tracking_events_visitor_idx").on(t.visitorId),
    index("tracking_events_customer_idx").on(t.customerKey),
    index("tracking_events_created_idx").on(t.createdAt),
    index("tracking_events_type_idx").on(t.type),
  ],
);

/** On-site popup campaigns rendered by the tracking snippet. */
export const popups = pgTable("popups", {
  ...projectScope(),
  id: serial().primaryKey(),
  name: text().notNull(),
  enabled: boolean().notNull().default(false),
  trigger: text().notNull().default("time"), // time | scroll | exit_intent | nth_visit | cart_value
  triggerValue: numeric({ precision: 14, scale: 2 }), // seconds / % / visit count / cart £
  title: text().notNull(),
  body: text(),
  ctaText: text(),
  ctaUrl: text(),
  createdBy: integer(),
  createdAt: ts().defaultNow(),
  updatedAt: ts().defaultNow(),
});

/** Application error log, deduplicated by fingerprint (repeats fold into one
 * row with a count). Rows arrive from three capture paths: uncaught server
 * errors (instrumentation `onRequestError`), server-side console.error calls
 * (patched in instrumentation `register`), and browser errors reported via
 * /api/errors/report. Reviewed on Super Admin → Errors. */
export const errorLogs = pgTable(
  "error_logs",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    fingerprint: text().notNull(), // hash of source + normalized message + top stack frame
    source: text().notNull(), // server | console | cron | client
    level: text().notNull().default("error"), // error | fatal
    message: text().notNull(),
    stack: text(),
    page: text(), // pathname (client) or request path (server)
    method: text(), // HTTP method for server errors
    userId: integer(), // reporter, when known (client reports)
    userAgent: text(),
    meta: jsonb(), // digest, route type, extra context
    requestId: text(), // correlation id (proxy-stamped x-request-id) of the latest occurrence
    breadcrumbs: jsonb(), // last ~20 client events before the error: [{t, type, msg}]
    firstRelease: text(), // app version when this fingerprint first appeared
    lastRelease: text(), // app version of the latest occurrence (regression spotting)
    count: integer().notNull().default(1), // occurrences folded into this row
    status: text().notNull().default("new"), // new | seen | resolved
    firstSeenAt: ts().defaultNow(),
    lastSeenAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("error_logs_fingerprint_idx").on(t.projectId, t.fingerprint),
    index("error_logs_status_idx").on(t.status, t.lastSeenAt),
  ],
);

/** Cross-instance mutex rows (see src/lib/db-lock.ts). One row per lock key;
 * `lockedAt` is stamped on acquire and pushed into the past on release. Used to
 * serialize the non-transactional recompute across app instances — a
 * session-level pg advisory lock can't hold across the stateless neon-http
 * driver's separate round-trips, so the lock lives in a row instead. */
export const appLocks = pgTable("app_locks", {
  key: text().primaryKey(),
  lockedAt: ts().notNull().defaultNow(),
  // Random token of the current holder. Release/refresh are owner-scoped so a
  // holder whose TTL lapsed can't free or keep alive whoever reclaimed the lock.
  owner: text(),
});

/** Web Push (VAPID) subscriptions captured from the website snippet — one row
 * per browser/device endpoint. Linked to a CRM customer when the visitor is
 * known (via the tracking visitorId / identified email). */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    ...projectScope(),
    endpoint: text().primaryKey(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    customerKey: text(),
    visitorId: text(),
    userAgent: text(),
    failures: integer().notNull().default(0),
    createdAt: ts().defaultNow(),
    lastSeenAt: ts().defaultNow(),
  },
  (t) => [index("push_subscriptions_customer_idx").on(t.customerKey)],
);

/** Log of push broadcasts/sends for the admin view. */
export const pushLog = pgTable("push_log", {
  ...projectScope(),
  id: serial().primaryKey(),
  title: text().notNull(),
  body: text(),
  url: text(),
  target: text().notNull().default("all"), // all | segment:<id> | customer:<key>
  sent: integer().notNull().default(0),
  failed: integer().notNull().default(0),
  createdBy: integer(),
  createdAt: ts().defaultNow(),
});

/** Staff Web Push subscriptions — the CRM as an installable PWA notifies its
 * OWN users (new inbound message, assigned task, approval…) even when the tab
 * is closed. Separate from push_subscriptions, which holds WEBSITE-visitor
 * marketing subscriptions; both sign with the same VAPID keys. */
export const staffPushSubscriptions = pgTable(
  "staff_push_subscriptions",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    userId: integer().notNull(),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text(),
    createdAt: ts().defaultNow(),
    lastSeenAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("staff_push_endpoint_uq").on(t.endpoint), index("staff_push_user_idx").on(t.userId)],
);

/** Right-to-be-forgotten erasure journal (§17 / audit C3). One row per admin-run
 * GDPR erasure — a durable, minimal SUPPRESSION record so an erasure survives a
 * backup restore. Restore is upsert-only, so replaying an archive taken BEFORE an
 * erasure silently resurrects that subject's PII; the restore path re-applies
 * every erasure journalled after the archive's snapshot using these rows. The
 * customer_key (a normalized email) is itself the identifier and is retained
 * deliberately under the Art. 17(3)(b) compliance-record basis — it's the minimum
 * needed to keep the person erased. Append-only (see backup APPEND_ONLY_TABLES). */
export const gdprErasures = pgTable(
  "gdpr_erasures",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    erasedByUserId: integer(), // null when run by an automated/cron path
    /** Per-table row counts deleted, exactly as gdprDelete returns them. */
    rowCounts: jsonb().$type<Record<string, number>>().default({}),
    erasedAt: ts().defaultNow(),
  },
  (t) => [index("gdpr_erasures_erased_at_idx").on(t.erasedAt), index("gdpr_erasures_key_idx").on(t.customerKey)],
);

/** In-app "Send feedback" reports (avatar menu): a bug/issue/recommendation with
 * the page, recent console logs and an optional screenshot. Processed by admins
 * on Super Admin → Feedback. */
export const feedback = pgTable(
  "feedback",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    userId: integer().notNull(),
    type: text().notNull(), // bug | issue | recommendation
    priority: text().notNull().default("normal"), // low | normal | high | urgent
    body: text().notNull(),
    page: text(), // pathname the reporter was on
    userAgent: text(),
    logs: text(), // recent console errors/warnings, newline-joined (capped)
    screenshot: text(), // JPEG data-URL, downscaled client-side (capped)
    context: jsonb().$type<FeedbackContext>(), // auto-captured environment (url, viewport, build, theme…)
    status: text().notNull().default("open"), // open | in_progress | done | dismissed
    adminNote: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [index("feedback_status_idx").on(t.status, t.createdAt)],
);

/** Brand photos/logos (Settings → Brand) — private Blob store, served back
 * through an authenticated download route like customer documents. */
export const brandAssets = pgTable("brand_assets", {
  ...projectScope(),
  id: serial().primaryKey(),
  filename: text().notNull(),
  url: text().notNull(),
  pathname: text(), // blob pathname, for deletion
  size: integer(),
  contentType: text(),
  uploadedBy: integer(),
  createdAt: ts().defaultNow(),
});

/** Kaisha Playbook — cached AI advice per page-context key (e.g. "pipeline",
 * "contacts", "overview). One row per context per project; regenerated on demand
 * from live numbers, so the drawer opens instantly on cached advice. */
export const playbookAdvice = pgTable("playbook_advice", {
  ...projectScope(),
  pageKey: text().primaryKey(),
  headline: text(),
  items: jsonb().$type<PlaybookItem[]>().notNull().default([]),
  model: text(),
  createdAt: ts().defaultNow(),
});

/** Backup runs (Super Admin → Backups) — full/incremental dumps shipped to
 * Google Drive. The manifest records per-table row counts; watermarks record
 * where the next incremental resumes from. */
export const backupRuns = pgTable(
  "backup_runs",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    type: text().$type<"full" | "incremental">().notNull(),
    status: text().$type<"running" | "done" | "failed">().notNull().default("running"),
    /** Drive file id of the uploaded archive (null until uploaded / when failed). */
    driveFileId: text(),
    filename: text(),
    sizeBytes: integer(),
    /** Per-table row counts included in this backup. */
    manifest: jsonb().$type<Record<string, number>>().default({}),
    /** Per-table high-water marks (max updatedAt/id) for the next incremental. */
    watermarks: jsonb().$type<Record<string, string | number>>().default({}),
    /** sha256 (hex) of the uploaded gzip — verified before any restore/download. */
    checksum: text(),
    /** Tables that failed to dump in this run (name → error); archive is partial. */
    tableErrors: jsonb().$type<Record<string, string> | null>(),
    error: text(),
    startedBy: integer(),
    startedAt: ts().defaultNow(),
    finishedAt: ts(),
  },
  (t) => [index("backup_runs_started_idx").on(t.startedAt)],
);

/**
 * One row per scheduled job, recording when it last STARTED and when it last
 * SUCCEEDED — which are not the same question, and only the second one is
 * health.
 *
 * Every liveness signal the app had before this was a by-product of some
 * subsystem's own bookkeeping: `sync_runs` for the daily cron, `backup_runs` for
 * backups, and — for the mail poller — the timestamp of the last inbound email,
 * which makes a quiet mailbox indistinguishable from a dead poller. Two of the
 * five crons wrote nothing at all and rendered a permanent "—". Worse, the one
 * table that was read reports the START of a run, so during the seven-day
 * outage of Aug 2026 the admin page cheerfully showed "last run today,
 * status: running" for six consecutive nights of a job that never finished.
 *
 * A heartbeat records ABSENCE, which is the property that matters: when the
 * platform kills a function at its time limit there is no error, no log and no
 * catch block — the only evidence is a success that never arrived. An
 * error-driven watchdog structurally cannot see that; a "should have run by
 * now" check is the only thing that can.
 *
 * `createdAt` exists so a job that has NEVER succeeded still becomes overdue on
 * a schedule rather than being excused forever for lack of a baseline. Absence
 * of success must age into an alarm, never into silence.
 */
export const jobHeartbeats = pgTable("job_heartbeats", {
  /** The job key, e.g. "/api/cron" — matches the scheduler registry, enforced by test. */
  job: text().primaryKey(),
  createdAt: ts().defaultNow(),
  lastStartedAt: ts(),
  lastSuccessAt: ts(),
  lastDurationMs: integer(),
  /** Why the last run failed; cleared by the next success. */
  lastError: text(),
  /** Resets to 0 on success. A climbing count is a job that runs and fails,
   * which looks identical to a healthy one if you only check "did it run". */
  consecutiveFailures: integer().notNull().default(0),
  /** How often this job is scheduled to run, in seconds. Kept in the row (not
   * only in code) so `overdueJobs()` is a single query rather than a join
   * against a constant the database cannot see. */
  expectedEverySeconds: integer(),
});

export type SyncRun = typeof syncRuns.$inferSelect;
export type JobHeartbeat = typeof jobHeartbeats.$inferSelect;
export type TrackingEvent = typeof trackingEvents.$inferSelect;
export type Popup = typeof popups.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type PushLogRow = typeof pushLog.$inferSelect;
export type ConnectionStatusRow = typeof connectionStatus.$inferSelect;
export type FeedbackRow = typeof feedback.$inferSelect;
export type ErrorLogRow = typeof errorLogs.$inferSelect;
export type BackupRun = typeof backupRuns.$inferSelect;
export type BrandAsset = typeof brandAssets.$inferSelect;
export type StaffPushSubscription = typeof staffPushSubscriptions.$inferSelect;
export type PlaybookAdviceRow = typeof playbookAdvice.$inferSelect;
